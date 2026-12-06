import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

assert.ok(process.env.PHASE5_TEST_SERVER);
assert.equal(process.env.ATTENDANCE_DB_NAME, 'attendance_4b_test');
assert.equal(process.env.WORKFORCE_DB_NAME, 'workforce_5_test');
const services = ['api-gateway', 'workforce-service', 'attendance-service'];
const listeners = services.map(() => createServer().listen(0, '127.0.0.1'));
await Promise.all(listeners.map((server) => once(server, 'listening')));
const [gateway, workforce, attendance] = listeners.map(
  (server) => server.address().port,
);
await Promise.all(
  listeners.map((server) => new Promise((resolve) => server.close(resolve))),
);
const env = {
  ...process.env,
  HOST: '127.0.0.1',
  GATEWAY_PORT: gateway,
  WORKFORCE_PORT: workforce,
  ATTENDANCE_PORT: attendance,
  WORKFORCE_URL: `http://127.0.0.1:${workforce}`,
  ATTENDANCE_URL: `https://127.0.0.1:${attendance}`,
  WORKFORCE_SERVICE_KEY: randomBytes(32).toString('base64url'),
  PUBLIC_APP_ORIGIN: 'https://phase5.example.test',
  NODE_ENV: 'production',
};
const children = services.map((name) =>
  spawn(process.execPath, ['dist/main.js'], {
    cwd: fileURLToPath(new URL(`../../${name}/`, import.meta.url)),
    env,
    stdio: 'ignore',
  }),
);
try {
  const origin = `http://127.0.0.1:${gateway}`;
  let healthy = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    assert.ok(
      children.every((child) => child.exitCode === null),
      'Compiled service exited during startup',
    );
    try {
      const res = await fetch(origin + '/health', {
        signal: AbortSignal.timeout(1000),
      });
      const result = await res.json();
      healthy =
        res.ok &&
        result.dependencies?.workforce?.status === 'up' &&
        result.dependencies?.attendance?.status === 'up';
    } catch {
      /* Services are still binding their listeners. */
    }
    if (healthy) break;
    await delay(200);
  }
  assert.ok(
    healthy,
    'Timed out waiting for the gateway and its private dependencies',
  );
  assert.equal((await fetch(origin + '/api/attendance/current')).status, 401);
  console.log(
    'Compiled Gateway, Workforce and mTLS Attendance passed the startup and session checks.',
  );
} finally {
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }),
  );
}
