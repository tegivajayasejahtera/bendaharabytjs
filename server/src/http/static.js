// @ts-check
import fs from "node:fs";
import path from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8", ".wasm": "application/wasm",
};
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".txt", ".map", ".ttf"]);

export const CSP = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; manifest-src 'self'";

/** Cache-Control per SPEC §2.2. @param {string} p request path after base-path stripping */
function cacheControl(p) {
  if (p.startsWith("/_app/immutable/")) return "public, max-age=31536000, immutable";
  if (p === "/_app/version.json" || p === "/service-worker.js" || p === "/manifest.webmanifest" || p === "/index.html") return "no-cache";
  if (p.startsWith("/icons/") || p.startsWith("/fonts/")) return "public, max-age=604800";
  return "no-cache";
}

/** @param {string} file @returns {fs.Stats | null} */
function statFile(file) {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

/**
 * Serve a file from the web build. Returns false when nothing matches (caller decides 404 / SPA fallback).
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {string} root build directory
 * @param {string} reqPath path after base-path stripping (leading "/")
 * @param {{basePath: string}} opts
 * @param {boolean} [asFallback] serve index.html for an unknown route
 */
export function serveStatic(req, res, root, reqPath, opts, asFallback = false) {
  let rel;
  try {
    rel = asFallback ? "/index.html" : decodeURIComponent(reqPath);
  } catch {
    return false;
  }
  if (rel.endsWith("/")) rel += "index.html";
  if (rel.includes("\0")) return false;
  const abs = path.join(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return false;
  const st = statFile(abs);
  if (!st) return false;

  const ext = path.extname(abs).toLowerCase();
  const type = /** @type {Record<string,string>} */ (TYPES)[ext] || "application/octet-stream";
  const servedPath = asFallback ? "/index.html" : rel;
  /** @type {Record<string, string | number>} */
  const headers = {
    "Content-Type": type,
    "Cache-Control": asFallback ? "no-cache" : cacheControl(servedPath),
    "X-Content-Type-Options": "nosniff",
  };
  if (ext === ".html") headers["Content-Security-Policy"] = CSP;
  if (servedPath === "/service-worker.js") headers["Service-Worker-Allowed"] = (opts.basePath || "") + "/";

  let file = abs;
  let size = st.size;
  let mtime = st.mtimeMs;
  if (COMPRESSIBLE.has(ext)) {
    const accept = String(req.headers["accept-encoding"] || "");
    headers["Vary"] = "Accept-Encoding";
    for (const [enc, suffix] of /** @type {[string,string][]} */ ([["br", ".br"], ["gzip", ".gz"]])) {
      if (!new RegExp("\\b" + enc + "\\b").test(accept)) continue;
      const cst = statFile(abs + suffix);
      if (cst) {
        file = abs + suffix; size = cst.size; mtime = cst.mtimeMs;
        headers["Content-Encoding"] = enc;
        break;
      }
    }
  }
  const etag = '"' + size.toString(16) + "-" + Math.floor(mtime).toString(16) + (headers["Content-Encoding"] ? "-" + headers["Content-Encoding"] : "") + '"';
  headers["ETag"] = etag;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  headers["Content-Length"] = size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") { res.end(); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}
