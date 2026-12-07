// Read-only checks shared by the local assessment and the deployed-origin workflow.
import assert from "node:assert/strict";

export async function checkSite(read) {
  const health = await read("/health", 200);
  const { dependencies } = JSON.parse(health.bytes);
  for (const name of ["workforce", "attendance"])
    assert.equal(dependencies[name].status, "up");

  const shell = await read("/reset-password", 200);
  const html = shell.bytes.toString();
  assert.match(html, /id="root"/);
  assert.match(shell.headers["content-type"], /text\/html/);
  assert.ok(shell.headers["strict-transport-security"]);
  assert.match(shell.headers["cache-control"], /no-cache/);
  const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/[\w.-]+\.js)"/);
  assert.ok(entry, "The reset page must reference a packaged JavaScript entry.");
  const script = await read(entry[1], 200);
  assert.match(script.headers["content-type"], /javascript/);
  assert.match(script.headers["cache-control"], /immutable/);
  await read("/assets/missing-smoke-check.js", 404);

  const identity = await read("/api/auth/me", 401);
  assert.match(identity.headers["cache-control"], /no-store/);
  console.log("HTTPS, database readiness, packaged assets and anonymous session checks passed.");
}

if (import.meta.main) {
  const base = new URL(process.argv[2]);
  assert.equal(base.protocol, "https:");
  assert.equal(base.href, base.origin + "/");
  await checkSite(async (path, status) => {
    const response = await fetch(new URL(path, base), {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, path + " returned " + response.status);
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      headers: Object.fromEntries(response.headers),
    };
  });
}
