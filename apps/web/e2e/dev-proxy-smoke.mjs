// Isolated development-proxy/file-boundary check. Identity is deliberately mocked as 401.
// The database-backed production-bundle workflows live in workflows.spec.ts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
const root = fileURLToPath(new URL("../../../", import.meta.url));
let identityReads = 0;
const upstream = createServer((req, res) => {
  if (req.url === "/api/auth/me") identityReads++;
  res
    .writeHead(401, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    })
    .end(JSON.stringify({ message: "Unauthorized" }));
});
upstream.listen(0, "127.0.0.1");
await once(upstream, "listening");
const socket = createSocket().listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise((resolve) => socket.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const child = spawn("npm", ["run", "dev:web"], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: "development",
    WEB_PORT: String(port),
    GATEWAY_PORT: String(upstream.address().port),
  },
  stdio: "ignore",
  detached: true,
});
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    assert.equal(
      child.exitCode,
      null,
      "Vite exited; stop any other Vite instance for this project before this isolated test.",
    );
    try {
      ready = (await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok;
    } catch {
      /* Await Vite. */
    }
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, "Development server did not become ready");
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/login");
  await page
    .getByRole("heading", { name: "Sign in to your workspace" })
    .waitFor();
  assert.ok(
    identityReads > 0,
    "Identity request did not pass through the development proxy",
  );
  // Use public repository documentation for this negative check; never request actual secrets.
  const denied = await fetch(origin + "/@fs/" + root + "README.md");
  assert.equal(
    denied.status,
    403,
    "Development file access escaped the web/dependency allowlist",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Development proxy, English login, and restricted repository-file access passed (isolated 401 gateway).",
  );
} finally {
  await browser?.close();
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    /* Child already exited. */
  }
  upstream.closeAllConnections();
  await new Promise((resolve) => upstream.close(resolve));
}
