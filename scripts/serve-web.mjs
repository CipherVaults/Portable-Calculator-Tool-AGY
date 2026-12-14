#!/usr/bin/env node
// Loopback-only (127.0.0.1) static HTTP server for target/web/.
import { createServer } from "node:http";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DIR = join(ROOT, "target", "web");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

export function startStaticServer({ dir = DEFAULT_DIR, port = 0, extraHeaders = {}, fixture } = {}) {
  const baseDir = resolve(dir);
  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }
    const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
    const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const safePath = resolve(baseDir, normalize(rel));
    if (!safePath.startsWith(baseDir) || !existsSync(safePath) || !statSync(safePath).isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = extname(safePath).toLowerCase();
    const contentType = MIME[ext] || "application/octet-stream";
    // Only an in-process QA caller can substitute a deployment response.
    const override = fixture?.(rel);
    const body = override?.body ?? readFileSync(safePath);
    res.writeHead(override?.status ?? 200, {
      "Content-Type": contentType,
      "Content-Length": body.length,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
      ...extraHeaders,
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  });

  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      resolvePromise({
        server,
        port: addr.port,
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => {
          server.close(done);
          // Chromium can keep a speculative connection open after its test tab closes.
          server.closeAllConnections();
        }),
      });
    });
  });
}

const isMain = process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const port = Number(process.argv[2] || 4173);
  if (!existsSync(DEFAULT_DIR)) {
    console.error("serve-web FAIL: target/web/ does not exist — run `node scripts/build-web.mjs` first.");
    process.exit(1);
  }
  startStaticServer({ dir: DEFAULT_DIR, port }).then(({ url }) => {
    console.log(`serve-web: serving target/web/ at ${url} (127.0.0.1 loopback only; Ctrl+C to stop)`);
  });
}
