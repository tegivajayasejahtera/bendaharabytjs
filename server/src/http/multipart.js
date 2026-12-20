// @ts-check
import { ApiError } from "./errors.js";

/**
 * Read a request body into a Buffer, refusing anything above `limit` bytes (413 too_large).
 * @param {import("node:http").IncomingMessage} req
 * @param {number} limit
 * @returns {Promise<Buffer>}
 */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      reject(new ApiError(413, "too_large", limit > 500000 ? "Permintaan terlalu besar." : undefined));
      return;
    }
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on("data", (/** @type {Buffer} */ c) => {
      if (failed) return;
      size += c.length;
      if (size > limit) {
        failed = true;
        chunks.length = 0;
        req.resume();
        reject(new ApiError(413, "too_large", limit > 500000 ? "Permintaan terlalu besar." : undefined));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => { if (!failed) resolve(Buffer.concat(chunks)); });
    req.on("error", (e) => { if (!failed) { failed = true; reject(e); } });
  });
}

/**
 * Parse a multipart/form-data body (fully buffered, small). Returns text fields and the files.
 * @param {Buffer} body
 * @param {string} contentType header value including the boundary
 * @returns {{fields: Record<string, string>, files: Record<string, {filename: string, type: string, data: Buffer}>}}
 */
export function parseMultipart(body, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || "");
  if (!m) throw new ApiError(400, "bad_request", "Permintaan tidak valid.");
  const boundary = Buffer.from("--" + (m[1] || m[2]));
  /** @type {Record<string,string>} */
  const fields = {};
  /** @type {Record<string, {filename: string, type: string, data: Buffer}>} */
  const files = {};
  let pos = body.indexOf(boundary);
  if (pos < 0) throw new ApiError(400, "bad_request", "Permintaan tidak valid.");
  while (pos >= 0) {
    pos += boundary.length;
    // "--" right after the boundary marks the end.
    if (body[pos] === 0x2d && body[pos + 1] === 0x2d) break;
    if (body[pos] === 0x0d && body[pos + 1] === 0x0a) pos += 2;
    const next = body.indexOf(boundary, pos);
    if (next < 0) throw new ApiError(400, "bad_request", "Permintaan tidak valid.");
    // Part = headers CRLFCRLF data CRLF (the CRLF before the next boundary belongs to the delimiter).
    const part = body.subarray(pos, next - 2 >= pos ? next - 2 : next);
    const sep = part.indexOf("\r\n\r\n");
    if (sep >= 0) {
      const head = part.subarray(0, sep).toString("utf8");
      const data = part.subarray(sep + 4);
      const name = /name="([^"]*)"/i.exec(head);
      const filename = /filename="([^"]*)"/i.exec(head);
      const ctype = /content-type:\s*([^\r\n;]+)/i.exec(head);
      if (name) {
        if (filename) files[name[1]] = { filename: filename[1], type: (ctype ? ctype[1] : "").trim().toLowerCase(), data: Buffer.from(data) };
        else fields[name[1]] = data.toString("utf8");
      }
    }
    pos = next;
  }
  return { fields, files };
}
