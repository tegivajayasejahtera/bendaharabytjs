// @ts-check
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { parseMultipart, readBody } from "../http/multipart.js";
import { withTx } from "../db/db.js";
import { getRaw, insertRow, nowIso } from "../db/store.js";
import { toApiRow } from "../db/entities.js";
import { isUuid } from "../domain/uuid.js";

export const MAX_RECEIPT_BYTES = 307200;
export const MAX_PER_TX = 3;
const MULTIPART_LIMIT = 400 * 1024;

/**
 * Detect the image type from magic bytes (the only trusted source).
 * @param {Buffer} b
 * @returns {{mime: string, ext: string} | null}
 */
export function sniffImage(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  if (b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Absolute path of a receipt file.
 * @param {string} dir receipts dir
 * @param {string} ledgerId
 * @param {string} id
 * @param {string} mime
 */
export function receiptPath(dir, ledgerId, id, mime) {
  return path.join(dir, ledgerId, id + "." + /** @type {Record<string,string>} */ (EXT)[mime]);
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerReceipts(router, app) {
  const { db, cfg } = app;

  // #11 upload
  router.add("POST", "/api/receipts", async (/** @type {any} */ c) => {
    const { ledgerId, member } = c.ident;
    if (member.role === "viewer") throw new ApiError(403, "read_only");
    const ct = String(c.req.headers["content-type"] || "");
    if (!/^multipart\/form-data/i.test(ct)) throw new ApiError(415, "unsupported_media", "Content-Type harus multipart/form-data.");
    const body = await readBody(c.req, MULTIPART_LIMIT);
    const { fields, files } = parseMultipart(body, ct);
    const id = (fields.id || "").trim();
    const txId = (fields.tx_id || "").trim();
    if (!isUuid(id)) throw badRequest("id harus UUID.", "id");
    if (!txId || txId.length > 200) throw badRequest("tx_id wajib diisi.", "tx_id");
    const dim = (/** @type {string} */ k) => {
      const n = Number(fields[k]);
      if (!/^\d+$/.test(fields[k] || "") || n < 1 || n > 4096) throw badRequest(k + " harus 1–4096.", k);
      return n;
    };
    const width = dim("width"), height = dim("height");
    const file = files.file;
    if (!file || file.data.length === 0) throw badRequest("Berkas wajib diisi.", "file");
    if (file.data.length > MAX_RECEIPT_BYTES) throw new ApiError(413, "too_large");
    const kind = sniffImage(file.data);
    if (!kind || (file.type && file.type !== kind.mime)) throw new ApiError(415, "unsupported_type");
    const sha = crypto.createHash("sha256").update(file.data).digest("hex");

    const existing = getRaw(db, "receipts", ledgerId, id);
    if (existing) {
      if (existing.sha256 === sha && !existing.deleted_at) return sendJson(c.res, 200, toApiRow("receipts", existing));
      throw new ApiError(409, "conflict", "ID struk sudah dipakai oleh berkas lain.");
    }
    const tx = getRaw(db, "transactions", ledgerId, txId);
    if (!tx || tx.deleted_at) throw new ApiError(409, "tx_missing");

    const dest = receiptPath(cfg.receiptsDir, ledgerId, id, kind.mime);
    const tmp = dest + ".tmp";
    fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
    try { fs.chmodSync(path.dirname(dest), 0o700); } catch { /* best effort */ }
    /** @type {any} */
    let row;
    try {
      withTx(db, () => {
        const n = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM receipts WHERE ledger_id = ? AND tx_id = ? AND deleted_at IS NULL").get(ledgerId, txId)).n;
        if (n >= MAX_PER_TX) throw new ApiError(409, "too_many");
        fs.writeFileSync(tmp, file.data, { mode: 0o600 });
        insertRow(db, "receipts", ledgerId, id, { tx_id: txId, mime: kind.mime, bytes: file.data.length, width, height, sha256: sha }, member.id, nowIso());
        fs.renameSync(tmp, dest); // atomic; a later COMMIT failure only leaves an orphan file the next purge ignores
        row = toApiRow("receipts", getRaw(db, "receipts", ledgerId, id));
      });
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      if (!(e instanceof ApiError)) try { fs.rmSync(dest, { force: true }); } catch { /* ignore */ }
      throw e;
    }
    sendJson(c.res, 201, row);
  });

  // #12 image bytes
  router.add("GET", "/api/receipts/:id/file", (/** @type {any} */ c) => {
    const r = getRaw(db, "receipts", c.ident.ledgerId, c.params.id);
    if (!r || r.deleted_at) throw new ApiError(404, "not_found");
    const file = receiptPath(cfg.receiptsDir, c.ident.ledgerId, r.id, r.mime);
    let st;
    try { st = fs.statSync(file); } catch { throw new ApiError(404, "not_found"); }
    const etag = '"' + r.sha256.slice(0, 32) + '"';
    const headers = {
      "Content-Type": r.mime, "Content-Length": String(st.size), "Cache-Control": "private, max-age=31536000, immutable", ETag: etag,
    };
    if (c.req.headers["if-none-match"] === etag) { c.res.writeHead(304, headers); c.res.end(); return; }
    c.res.writeHead(200, headers);
    if (c.req.method === "HEAD") { c.res.end(); return; }
    fs.createReadStream(file).pipe(c.res);
  });
}
