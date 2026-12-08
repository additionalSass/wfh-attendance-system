import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { checkSite } from "./smoke.mjs";

const compose = (args, input) =>
  execFileSync("infrastructure/stack/stack", ["compose", ...args], {
    input,
    encoding: "utf8",
  });
const [host, httpsPort, httpPort] = compose([
  "exec", "-T", "web", "printenv", "SITE_HOST", "HTTPS_PORT", "HTTP_PORT",
]).trim().split("\n");
assert.equal(host, "wfh.localhost", "Use a local assessment installation.");
for (const exposed of [httpsPort, httpPort]) {
  assert.equal(compose(["port", "web", exposed]).trim(), "127.0.0.1:" + exposed);
}
const port = Number(httpsPort);
const origin = new URL("https://" + host + ":" + port).origin;

async function call(path, { cookie, body, status = 200, headers = {} } = {}) {
  const binary = Buffer.isBuffer(body);
  const payload = binary ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port,
        servername: "wfh.localhost",
        path,
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: new URL(origin).host,
          origin,
          ...(cookie && { cookie }),
          ...(payload && {
            "content-type": binary
              ? "application/octet-stream"
              : "application/json",
          }),
          ...headers,
        },
        signal: AbortSignal.timeout(25000),
      },
      async (res) => {
        try {
          const peer = res.socket.getPeerX509Certificate();
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          assert.equal(
            res.statusCode,
            status,
            path + " returned " + res.statusCode,
          );
          resolve({ headers: res.headers, bytes: Buffer.concat(chunks), peer });
        } catch (error) {
          reject(error);
        }
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}
async function ready() {
  let last;
  for (let i = 0; i < 60; i++) {
    try {
      const { dependencies } = JSON.parse((await call("/health")).bytes);
      assert.equal(dependencies.attendance.status, "up");
      assert.equal(dependencies.workforce.status, "up");
      return;
    } catch (error) {
      last = error;
      await delay(1000);
    }
  }
  throw last;
}
await ready();
await checkSite((path, status) => call(path, { status }));
await call("/api/auth/login", {
  body: {},
  headers: { origin: "https://other.example" },
  status: 403,
});

// Use the actual driver and service TLS options. Route a mismatched name to the same server.
compose(
  ["exec", "-T", "workforce", "node", "--input-type=module", "-"],
  `
import assert from 'node:assert/strict';
import net from 'node:net';
import mysql from 'mysql2/promise';
import db from './dist/database/data-source.js';
const {host, port, username, password, ssl} = db.options;
assert.equal(ssl.verifyIdentity, true);
await assert.rejects(mysql.createConnection({
  host: 'wrong-name.example.test', port, user: username, password, ssl,
  stream: () => net.connect(port, host)
}), /not in the cert|does not match|altnames/i);`,
);
console.log("MySQL rejected a certificate presented for a different hostname.");

// Seed only this loopback fixture. Production account setup belongs to the mailbox owner.
const tag = "STACK-" + randomBytes(5).toString("hex").toUpperCase();
const password = randomBytes(24).toString("base64url");
const emails = ["hr", "employee"].map(
  (role) => tag + "-" + role + "@example.test",
);
compose(
  [
    "run",
    "--rm",
    "-T",
    "--no-deps",
    "migrate-workforce",
    "node",
    "--input-type=module",
    "-",
  ],
  `
import db from './dist/database/data-source.js';
import {hashPassword} from './dist/workforce/credentials.js';
await db.initialize();
try {
  await db.transaction(async tx => {
    const [existing] = await tx.query("SELECT COUNT(*) n FROM employees WHERE employee_number NOT LIKE 'STACK-%' OR email NOT LIKE '%@example.test'");
    if (Number(existing.n)) throw new Error('Use a dedicated assessment database.');
    const dept = await tx.query('INSERT INTO departments(code,name) VALUES (?,?)', ['${tag}', 'Assessment fixture']);
    const hash = await hashPassword('${password}');
    for (const [role, email] of [['HR_ADMIN','${emails[0]}'],['EMPLOYEE','${emails[1]}']]) {
      await tx.query("INSERT INTO employees(employee_number,full_name,email,password_hash,department_id,role,work_timezone) VALUES (?,?,?,?,?,?,?)", ['${tag}'+role, role, email, hash, dept.insertId, role, 'Asia/Jakarta']);
    }
  });
} finally { await db.destroy(); }`,
);
async function login(email) {
  const res = await call("/api/auth/login", { body: { email, password } });
  const header = res.headers["set-cookie"][0];
  for (const flag of [
    "__Host-wfh_session=",
    "HttpOnly",
    "Secure",
    "SameSite=Strict",
  ])
    assert.ok(header.includes(flag));
  return { id: JSON.parse(res.bytes).id, cookie: header.split(";")[0] };
}
const hr = await login(emails[0]);
const employee = await login(emails[1]);
await call("/api/employees", { cookie: employee.cookie, status: 403 });
const policy = await call("/api/hr/attendance/policies", {
  cookie: hr.cookie,
  status: 201,
  body: {
    code: tag,
    version: 1,
    localStart: "00:00:00",
    localEnd: "00:00:00",
    endDayOffset: 1,
    graceMinutes: 5,
  },
});
const assignments = `/api/hr/attendance/employees/${employee.id}/assignments`;
const assignment = await call(assignments, {
  cookie: hr.cookie,
  status: 201,
  body: {
    policyVersionId: JSON.parse(policy.bytes).id,
    effectiveFrom: "2024-01-01",
  },
});
const timezonePath = `${assignments}/${JSON.parse(assignment.bytes).id}/timezones`;
const current = JSON.parse(
  (await call("/api/attendance/current", { cookie: employee.cookie })).bytes,
);
const workDate = Temporal.Instant.from(current.asOf)
  .toZonedDateTimeISO("Asia/Jayapura")
  .toPlainDate()
  .toString();
await call(timezonePath, { cookie: employee.cookie, status: 403 });
await call(timezonePath, {
  cookie: hr.cookie,
  status: 201,
  body: { workTimezone: "Asia/Jayapura", effectiveFrom: workDate },
});
const localSchedule = JSON.parse(
  (await call("/api/attendance/current", { cookie: employee.cookie })).bytes,
);
assert.equal(
  localSchedule.shifts.find((shift) => shift.workDate === workDate)?.workTimezone,
  "Asia/Jayapura",
);
const punch = {
  cookie: employee.cookie,
  body: readFileSync("apps/attendance-service/test/fixtures/astronaut.png"),
  headers: { "Idempotency-Key": tag },
};
const checkInPath = `/api/attendance/check-in?source=MANUAL&workDate=${workDate}&expectedWorkTimezone=Asia%2FJayapura`;
const receipt = JSON.parse((await call(checkInPath, punch)).bytes);
await call(
  "/api/attendance/check-out?source=MANUAL&sessionId=" + receipt.sessionId,
  punch,
);
const path = "/api/hr/attendance/evidence/" + receipt.eventId + "/photo";
await call(path, { cookie: employee.cookie, status: 403 });
const before = await call(path, { cookie: hr.cookie });
assert.match(before.headers["cache-control"], /no-store/);
assert.equal(before.headers["content-type"], "image/jpeg");
compose(["restart", "mysql", "workforce", "attendance", "gateway", "web"]);
await ready();
assert.ok((await call(path, { cookie: hr.cookie })).bytes.equals(before.bytes));
assert.deepEqual(
  JSON.parse((await call(checkInPath, punch)).bytes),
  receipt,
);
const stored = JSON.parse(
  (await call(`/api/attendance/sessions/${receipt.sessionId}`, { cookie: employee.cookie })).bytes,
);
assert.equal(stored.workTimezone, "Asia/Jayapura");
assert.equal(stored.status, "COMPLETED");
await call("/api/auth/logout", { cookie: hr.cookie, body: {}, status: 204 });
await call("/api/auth/me", { cookie: hr.cookie, status: 401 });
console.log(
  "HTTPS login, role restrictions, WFH timezone changes, encrypted CICO, authorized retrieval and replay after a full restart passed.",
);

if (process.argv.includes("--browser")) {
  const { chromium, expect } = await import("@playwright/test");
  // Trust only the leaf already verified with the installation CA by Node.
  const current = await call("/login");
  const spki = current.peer.publicKey.export({ type: "spki", format: "der" });
  const pin = createHash("sha256").update(spki).digest("base64");
  const browser = await chromium.launch({
    args: ["--ignore-certificate-errors-spki-list=" + pin],
  });
  try {
    const page = await browser.newPage();
    await page.goto(origin + "/login");
    await page.getByLabel("Work email", { exact: true }).fill(emails[0]);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Attendance monitoring", exact: true }),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.getByRole("link", { name: "Employee directory", exact: true }),
    ).toBeVisible();
    assert.ok(await page.evaluate(() => window.isSecureContext));
    await page.reload();
    const skip = page.getByRole("link", { name: "Skip navigation" });
    await expect(skip).toBeAttached();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
    await page.goto(origin + "/hr/attendance/" + receipt.sessionId);
    await expect(page.getByText("WORK DATE · WIT")).toBeVisible();
    await page
      .getByRole("button", { name: "View protected photo" })
      .first()
      .click();
    const image = page.getByAltText(/Protected attendance evidence/);
    await expect(image).toBeVisible();
    assert.ok(
      await image.evaluate(async (element) => {
        await element.decode();
        return element.naturalWidth > 0;
      }),
    );
    await page.goto(origin + `/hr/employees/${employee.id}`);
    await page.getByRole("button", { name: "Work timezones", exact: true }).click({ timeout: 20000 });
    const timezoneDialog = page.getByRole("dialog", { name: /Work timezones/ });
    await expect(timezoneDialog.getByLabel("First work date")).toBeVisible();
    await expect(timezoneDialog.getByRole("row").filter({ hasText: "WIT" })).toContainText(workDate);
    console.log(
      "Chromium signed in over HTTPS and verified keyboard navigation, the saved photo and the work timezone form.",
    );
  } finally {
    await browser.close();
  }
}
if (process.argv.includes("--demo") && process.stdout.isTTY) {
  console.log(
    "Demo HR login:",
    emails[0],
    "\nDemo employee login:",
    emails[1],
    "\nDemo password:",
    password,
  );
}
