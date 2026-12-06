// Test-only same-origin host for the production bundle and the actual Gateway.
import { createServer, request } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
if (!process.env.PHASE5_TEST_SERVER)
  throw new Error("Disposable environment required");
const root = fileURLToPath(new URL("../dist/", import.meta.url));
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const server = createServer(async (req, res) => {
  if (req.url?.startsWith("/api/")) {
    const upstream = request(
      {
        hostname: "127.0.0.1",
        port: Number(process.env.GATEWAY_PORT),
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on("aborted", () => upstream.destroy());
    req.pipe(upstream);
    return;
  }
  try {
    const path = decodeURIComponent(
      new URL(req.url, "http://fixture").pathname,
    );
    let file = resolve(root, "." + path);
    if (file !== resolve(root) && !file.startsWith(root)) {
      res.writeHead(404).end();
      return;
    }
    if (!extname(path)) file = resolve(root, "index.html");
    const body = await readFile(file);
    res
      .writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      })
      .end(body);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.env.WEB_PORT), "127.0.0.1");
