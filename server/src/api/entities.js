// @ts-check
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { REST_ENTITIES, toApiRow } from "../db/entities.js";
import { getRaw } from "../db/store.js";
import { applyOps } from "../sync/push.js";
import { uuidv7 } from "../domain/uuid.js";
import { sxFor } from "../sx.js";

/** @param {string} s */
const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
/** @param {string} s */
const unb64 = (s) => Buffer.from(s, "base64url").toString("utf8");

/**
 * Parse ?limit (default 50, max 500).
 * @param {URLSearchParams} q
 */
export function pageLimit(q) {
  const raw = q.get("limit");
  if (raw === null) return 50;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw badRequest("limit harus 1–500.", "limit");
  return n;
}

/** @param {string} entity */
function requireEntity(entity) {
  if (!REST_ENTITIES.includes(entity)) throw new ApiError(404, "not_found");
}

/**
 * Map a push result to an HTTP response for the single-row REST endpoints (#9, #10).
 * @param {import("node:http").ServerResponse} res
 * @param {any} r
 * @param {{created?: boolean, deleteOp?: boolean}} [o]
 */
function respondResult(res, r, o = {}) {
  switch (r.status) {
    case "applied":
    case "duplicate":
      return sendJson(res, o.created ? 201 : 200, o.deleteOp ? { version: r.version } : { version: r.version, row: r.row });
    case "conflict":
      return sendJson(res, 409, { error: "Data sudah diubah di perangkat lain.", code: "conflict", server: r.server });
    case "gone":
      return sendJson(res, o.deleteOp ? 404 : 410, { error: o.deleteOp ? "Data tidak ditemukan." : "Data sudah dihapus permanen.", code: o.deleteOp ? "not_found" : "gone" });
    default: {
      const status = r.code === "read_only" || r.code === "forbidden_field" ? 403 : 400;
      return sendJson(res, status, { error: r.error, code: r.code, ...(r.field ? { details: { field: r.field } } : {}) });
    }
  }
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerEntities(router, app) {
  const { db } = app;
  const usernames = () => new Map(/** @type {any[]} */ (db.prepare("SELECT id, username FROM users").all()).map((u) => [u.id, u.username]));

  // #7 transactions list with filters
  router.add("GET", "/api/transactions", (/** @type {any} */ c) => {
    const q = c.query;
    const limit = pageLimit(q);
    const where = ["ledger_id = ?", "deleted_at IS NULL"];
    if (q.get("include_pending") !== "1") where.push("approval_status = 'approved'");
    /** @type {any[]} */
    const params = [c.ident.ledgerId];
    const date = (/** @type {string} */ k) => {
      const v = q.get(k);
      if (v === null) return null;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(k + " harus YYYY-MM-DD.", k);
      return v;
    };
    const from = date("from"), to = date("to");
    if (from) { where.push("date >= ?"); params.push(from); }
    if (to) { where.push("date <= ?"); params.push(to); }
    const acc = q.get("account_id");
    if (acc) { where.push("(account_id = ? OR to_account_id = ?)"); params.push(acc, acc); }
    const cat = q.get("category_id");
    if (cat) { where.push("(category_id = ? OR category_id IN (SELECT id FROM categories WHERE ledger_id = ? AND parent_id = ?))"); params.push(cat, c.ident.ledgerId, cat); }
    const kind = q.get("kind");
    if (kind) {
      if (!["expense", "income", "transfer", "adjustment"].includes(kind)) throw badRequest("kind tidak valid.", "kind");
      where.push("kind = ?"); params.push(kind);
    }
    const mem = q.get("member_id");
    if (mem) { where.push("member_id = ?"); params.push(mem); }
    const tag = q.get("tag_id");
    if (tag) { where.push("EXISTS (SELECT 1 FROM json_each(transactions.tag_ids) WHERE value = ?)"); params.push(tag); }
    const text = (q.get("q") || "").trim();
    if (text) {
      const like = "%" + text.toLowerCase().replace(/[\\%_]/g, (m) => "\\" + m) + "%";
      let clause = "(lower(note) LIKE ? ESCAPE '\\' OR category_id IN (SELECT id FROM categories WHERE ledger_id = ? AND lower(name) LIKE ? ESCAPE '\\')";
      params.push(like, c.ident.ledgerId, like);
      if (/^\d+$/.test(text)) { clause += " OR amount = ? OR base_amount = ?"; params.push(Number(text), Number(text)); }
      where.push(clause + ")");
    }
    const cursor = q.get("cursor");
    if (cursor) {
      let k;
      try { k = JSON.parse(unb64(cursor)); } catch { throw badRequest("cursor tidak valid.", "cursor"); }
      if (!Array.isArray(k) || k.length !== 3 || !k.every((x) => typeof x === "string")) throw badRequest("cursor tidak valid.", "cursor");
      where.push("(date, created_at, id) < (?, ?, ?)"); params.push(k[0], k[1], k[2]);
    }
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM transactions WHERE " + where.join(" AND ") + " ORDER BY date DESC, created_at DESC, id DESC LIMIT ?",
    ).all(...params, limit + 1));
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    sendJson(c.res, 200, {
      items: page.map((r) => toApiRow("transactions", { ...r })),
      next_cursor: more && last ? b64(JSON.stringify([last.date, last.created_at, last.id])) : null,
    });
  });

  // #6 generic list
  router.add("GET", "/api/:entity", (/** @type {any} */ c) => {
    const entity = c.params.entity;
    requireEntity(entity);
    const limit = pageLimit(c.query);
    const where = ["ledger_id = ?"];
    /** @type {any[]} */
    const params = [c.ident.ledgerId];
    if (c.query.get("include_deleted") !== "1") where.push("deleted_at IS NULL");
    const since = c.query.get("updated_since");
    if (since) {
      if (Number.isNaN(Date.parse(since))) throw badRequest("updated_since tidak valid.", "updated_since");
      where.push("updated_at >= ?"); params.push(since);
    }
    const cursor = c.query.get("cursor");
    if (cursor) {
      if (cursor.length > 512) throw badRequest("cursor tidak valid.", "cursor");
      where.push("id > ?"); params.push(unb64(cursor));
    }
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM " + entity + " WHERE " + where.join(" AND ") + " ORDER BY id LIMIT ?").all(...params, limit + 1));
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    const un = usernames();
    sendJson(c.res, 200, {
      items: page.map((r) => toApiRow(entity, { ...r }, (u) => un.get(u), c.userRow.id)),
      next_cursor: more ? b64(page[page.length - 1].id) : null,
    });
  });

  // #8 one row (tombstones included)
  router.add("GET", "/api/:entity/:id", (/** @type {any} */ c) => {
    requireEntity(c.params.entity);
    const raw = getRaw(db, c.params.entity, c.ident.ledgerId, c.params.id);
    if (!raw) throw new ApiError(404, "not_found");
    const un = usernames();
    sendJson(c.res, 200, toApiRow(c.params.entity, raw, (u) => un.get(u), c.userRow.id));
  });

  // #9 upsert one row
  router.add("PUT", "/api/:entity/:id", async (/** @type {any} */ c) => {
    const entity = c.params.entity;
    requireEntity(entity);
    if (entity === "receipts") throw new ApiError(405, "method_not_allowed", "Foto struk hanya lewat unggahan.");
    const body = await c.json();
    if (!body || typeof body !== "object" || typeof body.data !== "object" || body.data === null) throw badRequest("Isi permintaan harus {base_version, data}.", "data");
    const sx = sxFor(app, c.ident);
    const existed = !!getRaw(db, entity, sx.ledgerId, c.params.id);
    const { results } = applyOps(sx, [{ op_id: uuidv7(), entity, id: c.params.id, op: "upsert", base_version: body.base_version ?? 0, data: body.data }]);
    respondResult(c.res, results[0], { created: !existed });
  });

  // #10 tombstone one row
  router.add("DELETE", "/api/:entity/:id", (/** @type {any} */ c) => {
    const entity = c.params.entity;
    requireEntity(entity);
    const bv = Number(c.query.get("base_version"));
    if (c.query.get("base_version") === null || !Number.isInteger(bv) || bv < 0) throw badRequest("base_version wajib diisi.", "base_version");
    const sx = sxFor(app, c.ident);
    const { results } = applyOps(sx, [{ op_id: uuidv7(), entity, id: c.params.id, op: "delete", base_version: bv }]);
    respondResult(c.res, results[0], { deleteOp: true });
  });
}
