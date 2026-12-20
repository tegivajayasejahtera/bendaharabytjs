// @ts-check
import zlib from "node:zlib";

/** JSON payloads smaller than this are sent uncompressed. */
export const JSON_COMPRESS_MIN_BYTES = 1024;

/**
 * @param {import("node:http").ServerResponse} res
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [headers]
 */
export function sendJson(res, status, body, headers) {
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  let buf = raw;
  let encoding = "";
  const ae = String(/** @type {any} */ (res.req)?.headers?.["accept-encoding"] || "");
  if (raw.length >= JSON_COMPRESS_MIN_BYTES) {
    // Large API payloads (first sync, exports metadata, etc.) are often the biggest transfer
    // cost on mobile. Negotiate Brotli first, then gzip, and only when the client did not opt out.
    if (/\bbr\b/.test(ae)) {
      buf = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
      encoding = "br";
    } else if (/\bgzip\b/.test(ae)) {
      buf = zlib.gzipSync(raw, { level: 6 });
      encoding = "gzip";
    }
  }
  /** @type {Record<string, string | number>} */
  const outHeaders = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": buf.length,
    "Cache-Control": "no-store",
    ...(encoding ? { "Content-Encoding": encoding, Vary: "Accept-Encoding" } : {}),
    ...(headers || {}),
  };
  res.writeHead(status, outHeaders);
  res.end(buf);
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {number} status
 * @param {string | Buffer} body
 * @param {string} type
 * @param {Record<string, string>} [headers]
 */
export function sendBuffer(res, status, body, type, headers) {
  const buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  res.writeHead(status, { "Content-Type": type, "Content-Length": buf.length, ...(headers || {}) });
  res.end(buf);
}
