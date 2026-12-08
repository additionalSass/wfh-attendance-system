import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
assert.ok(process.env.PHASE5_TEST_SERVER, "Disposable server guard required");
assert.equal(process.env.ATTENDANCE_DB_NAME, "attendance_4b_test");
assert.equal(process.env.WORKFORCE_DB_NAME, "workforce_5_test");
const options = {
  host: process.env.MYSQL_HOST,
  port: Number(process.env.MYSQL_PORT),
  ssl: {
    ca: readFileSync(process.env.ATTENDANCE_DB_CA_FILE),
    rejectUnauthorized: true,
    verifyIdentity: true,
  },
};
const workforceDb = await mysql.createConnection({
  ...options,
  user: process.env.WORKFORCE_DB_USER,
  password: process.env.WORKFORCE_DB_PASSWORD,
  database: process.env.WORKFORCE_DB_NAME,
});
const attendanceDb = await mysql.createConnection({
  ...options,
  user: process.env.ATTENDANCE_DB_USER,
  password: process.env.ATTENDANCE_DB_PASSWORD,
  database: process.env.ATTENDANCE_DB_NAME,
});
const children = [];
const startupLogs = new Map();
const messages = [];
const mail = createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/mail") {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 20000) {
        res.writeHead(413).end();
        return;
      }
    }
    messages.push(JSON.parse(body));
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ id: "disposable-mail" }));
  } else if (req.method === "GET" && req.url?.startsWith("/latest?")) {
    const address = new URL(req.url, "http://fixture").searchParams.get(
      "email",
    );
    const m = messages.findLast((v) => v.to.includes(address));
    res
      .writeHead(m ? 200 : 404, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      })
      .end(JSON.stringify(m ?? {}));
  } else res.writeHead(404).end();
});
async function port() {
  const socket = createTcpServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const p = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return p;
}
try {
  for (const db of [workforceDb, attendanceDb]) {
    const [[server]] = await db.query("SELECT @@server_uuid uuid");
    assert.equal(server.uuid, process.env.PHASE5_TEST_SERVER);
  }
  const { hashPassword } =
    await import("../../workforce-service/dist/workforce/credentials.js");
  const password = randomBytes(24).toString("base64url");
  const [department] = await workforceDb.execute(
    "INSERT INTO departments (code,name) VALUES ('P7','Browser Test Department')",
  );
  const newPerson = async (number, role = "EMPLOYEE") => {
    const [result] = await workforceDb.execute(
      "INSERT INTO employees(employee_number,full_name,email,password_hash,department_id,role,work_timezone) VALUES (?,?,?,?,?,?,'Asia/Jakarta')",
      [
        number,
        `Browser ${number}`,
        number.toLowerCase() + "@example.test",
        await hashPassword(password),
        department.insertId,
        role,
      ],
    );
    return result.insertId;
  };
  const hrId = await newPerson("P7HR", "HR_ADMIN");
  const employeeId = await newPerson("P7EMP");
  await newPerson("P7RESET");
  const travelId = await newPerson("P7TRAVEL");
  // Enough records to exercise the actual Workforce cursor, with no login password.
  for (let i = 0; i < 28; i++)
    await workforceDb.execute(
      "INSERT INTO employees(employee_number,full_name,email,password_hash,department_id,role,work_timezone) VALUES (?,?,?,'unset',?,'EMPLOYEE','Asia/Makassar')",
      [
        `P7PAGE${i}`,
        `Browser page ${i}`,
        `p7page${i}@example.test`,
        department.insertId,
      ],
    );
  const [policy] = await attendanceDb.execute(
    "INSERT INTO shift_policy_versions(code,version,local_start,local_end,end_day_offset,grace_minutes) VALUES ('P7ALLDAY',1,'00:00:00','00:00:00',1,0)",
  );
  const [assignment] = await attendanceDb.execute(
    "INSERT INTO shift_assignments(employee_id,policy_version_id,work_timezone,effective_from) VALUES (?,?,'Asia/Jakarta','2020-01-01')",
    [employeeId, policy.insertId],
  );
  await attendanceDb.execute(
    "INSERT INTO shift_assignment_timezones(assignment_id,work_timezone,effective_from) VALUES (?,'Asia/Makassar','2020-01-01')",
    [assignment.insertId],
  );
  const [dayPolicy] = await attendanceDb.execute(
    "INSERT INTO shift_policy_versions(code,version,local_start,local_end,end_day_offset,grace_minutes) VALUES ('P7NORMAL',1,'08:00:00','17:00:00',0,5)",
  );
  await attendanceDb.execute(
    "INSERT INTO shift_assignments(employee_id,policy_version_id,work_timezone,effective_from) VALUES (?,?,'Asia/Jakarta','2020-01-01')",
    [travelId, dayPolicy.insertId],
  );
  mail.listen(0, "127.0.0.1");
  await once(mail, "listening");
  const mailOrigin = `http://127.0.0.1:${mail.address().port}`;
  const [gatewayPort, workforcePort, attendancePort, webPort] =
    await Promise.all([port(), port(), port(), port()]);
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    GATEWAY_PORT: String(gatewayPort),
    WORKFORCE_PORT: String(workforcePort),
    ATTENDANCE_PORT: String(attendancePort),
    WEB_PORT: String(webPort),
    WORKFORCE_URL: `http://127.0.0.1:${workforcePort}`,
    ATTENDANCE_URL: `https://127.0.0.1:${attendancePort}`,
    PUBLIC_APP_ORIGIN: `http://127.0.0.1:${webPort}`,
    NODE_ENV: "test",
    EVIDENCE_WORKERS: "1", // Browser workflows upload one photograph at a time.
    WORKFORCE_SERVICE_KEY: randomBytes(32).toString("base64url"),
    RESEND_API_KEY: "disposable-only-key",
    RESET_EMAIL_FROM: "test@example.test",
    PHASE7_MAIL_CAPTURE: mailOrigin + "/mail",
    GATEWAY_TRUSTED_PROXIES: "",
    ATTENDANCE_GEOCODER_URL: "",
    ATTENDANCE_IP_GEOCODER_URL: "",
    PHASE7_WEB_ORIGIN: `http://127.0.0.1:${webPort}`,
    PHASE7_PASSWORD: password,
    PHASE7_EMPLOYEE_ID: String(employeeId),
    PHASE7_TRAVEL_ID: String(travelId),
    PHASE7_HR_ID: String(hrId),
    PHASE7_DEPARTMENT_ID: String(department.insertId),
    PHASE7_MAIL_ORIGIN: mailOrigin,
  };
  for (const service of [
    "workforce-service",
    "attendance-service",
    "api-gateway",
  ]) {
    children.push(
      spawn(
        process.execPath,
        [
          ...(service === "workforce-service"
            ? [
                "--import",
                fileURLToPath(new URL("./mail-preload.mjs", import.meta.url)),
              ]
            : []),
          "dist/main.js",
        ],
        {
          cwd: root + "apps/" + service,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        },
      ),
    );
    const child = children.at(-1);
    child.testName = service;
    const append = (chunk) =>
      startupLogs.set(
        child.pid,
        ((startupLogs.get(child.pid) ?? "") + chunk).slice(-12000),
      );
    child.stdout.on("data", append);
    child.stderr.on("data", append);
  }
  children.push(
    spawn(
      process.execPath,
      [fileURLToPath(new URL("./serve-built.mjs", import.meta.url))],
      { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true },
    ),
  );
  const webChild = children.at(-1);
  webChild.testName = "web";
  const webLog = (chunk) =>
    startupLogs.set(
      webChild.pid,
      ((startupLogs.get(webChild.pid) ?? "") + chunk).slice(-12000),
    );
  webChild.stdout.on("data", webLog);
  webChild.stderr.on("data", webLog);
  let ready = false;
  for (let i = 0; i < 100; i++) {
    const exited = children.find((child) => child.exitCode !== null);
    if (exited) {
      const messages = (startupLogs.get(exited.pid) ?? "")
        .split("\n")
        .filter((line) =>
          /Error|EADDR|ECONN|ENOENT|Invalid|Missing/.test(line),
        );
      throw new Error(
        `Browser-test service ${exited.testName} exited: ${messages.join("\n")}`,
      );
    }
    try {
      const [health, web] = await Promise.all([
        fetch(`http://127.0.0.1:${gatewayPort}/health`),
        fetch(env.PHASE7_WEB_ORIGIN),
      ]);
      const status = await health.json();
      ready =
        web.ok &&
        status.dependencies?.attendance?.status === "up" &&
        status.dependencies?.workforce?.status === "up";
    } catch {
      /* Await isolated services. */
    }
    if (ready) break;
    await delay(200);
  }
  assert.ok(ready, "Disposable browser services did not become healthy");
  const cli = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  const browser = spawn(process.execPath, [cli, "test"], {
    cwd: root + "apps/web",
    env,
    stdio: "inherit",
    detached: true,
  });
  children.push(browser);
  const [code] = await once(browser, "exit");
  assert.equal(code, 0, "Browser integration tests failed");
  console.log(
    "Phase 7 browser integration completed against the real gateway, both services, TLS MySQL and encrypted evidence.",
  );
} finally {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") {
        console.error("Could not stop a disposable test process");
        process.exitCode = 1;
      }
    }
  }
  await Promise.all(
    children.map(async (c) => {
      if (c.exitCode !== null || c.signalCode !== null) return;
      await Promise.race([
        once(c, "exit"),
        delay(5000, undefined, { ref: false }).then(() => c.kill("SIGKILL")),
      ]);
    }),
  );
  mail.closeAllConnections();
  await new Promise((resolve) => mail.close(resolve));
  await workforceDb.end();
  await attendanceDb.end();
}
