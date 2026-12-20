// @ts-check
import { COLUMNS, toDbValue } from "./entities.js";

/** @param {string} entity */
const hasLedgerCol = (entity) => entity !== "ledgers";

/** Current UTC timestamp, ISO-8601 with ms. */
export const nowIso = () => new Date().toISOString();

/**
 * Append a change_log entry and return its seq (= the new row version).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {string} entity
 * @param {string} rowId
 * @param {"upsert"|"delete"} op
 * @param {string | null} memberId
 * @param {string} now
 * @returns {number}
 */
export function logChange(db, ledgerId, entity, rowId, op, memberId, now) {
  const r = db.prepare("INSERT INTO change_log (ledger_id, entity, row_id, op, member_id, at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(ledgerId, entity, rowId, op, memberId, now);
  return Number(r.lastInsertRowid);
}

/**
 * Raw row (tombstones included) of a ledger-scoped entity.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} entity
 * @param {string} ledgerId
 * @param {string} id
 * @returns {Record<string, any> | undefined}
 */
export function getRaw(db, entity, ledgerId, id) {
  const sql = hasLedgerCol(entity)
    ? "SELECT * FROM " + entity + " WHERE id = ? AND ledger_id = ?"
    : "SELECT * FROM " + entity + " WHERE id = ?";
  const r = /** @type {any} */ (hasLedgerCol(entity) ? db.prepare(sql).get(id, ledgerId) : db.prepare(sql).get(id));
  return r ? { ...r } : undefined;
}

/**
 * Insert a new row with a fresh version. `vals` are coerced JS values keyed by writable column;
 * `extra` carries raw server-only columns (members.user_id).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} entity
 * @param {string} ledgerId
 * @param {string} id
 * @param {Record<string, unknown>} vals
 * @param {string | null} memberId actor (created_by / updated_by)
 * @param {string} now
 * @param {Record<string, unknown>} [extra]
 * @returns {number} version
 */
export function insertRow(db, entity, ledgerId, id, vals, memberId, now, extra = {}) {
  const version = logChange(db, ledgerId, entity, id, "upsert", memberId, now);
  const specs = COLUMNS[entity];
  const cols = ["id"];
  const params = [id];
  if (hasLedgerCol(entity)) { cols.push("ledger_id"); params.push(ledgerId); }
  for (const [c, spec] of Object.entries(specs)) {
    cols.push(c);
    // Direct inserts (seeds, v3 helpers) may omit columns that have a declared default.
    let v = vals[c];
    if (v === undefined && spec[2] !== undefined) v = typeof spec[2] === "object" && spec[2] !== null ? JSON.parse(JSON.stringify(spec[2])) : spec[2];
    params.push(toDbValue(spec, v));
  }
  for (const [c, v] of Object.entries(extra)) { cols.push(c); params.push(/** @type {any} */ (v)); }
  cols.push("version", "created_at", "created_by", "updated_at", "updated_by", "deleted_at");
  params.push(version, now, memberId, now, memberId, null);
  db.prepare("INSERT INTO " + entity + " (" + cols.join(", ") + ") VALUES (" + cols.map(() => "?").join(", ") + ")").run(...params);
  return version;
}

/**
 * Replace all writable columns of an existing row (clearing the tombstone) with a fresh version.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} entity
 * @param {string} ledgerId
 * @param {string} id
 * @param {Record<string, unknown>} vals
 * @param {string | null} memberId
 * @param {string} now
 * @returns {number} version
 */
export function updateRow(db, entity, ledgerId, id, vals, memberId, now) {
  const version = logChange(db, ledgerId, entity, id, "upsert", memberId, now);
  const specs = COLUMNS[entity];
  const sets = [];
  const params = [];
  for (const [c, spec] of Object.entries(specs)) {
    sets.push(c + " = ?");
    params.push(toDbValue(spec, vals[c]));
  }
  sets.push("version = ?", "updated_at = ?", "updated_by = ?", "deleted_at = NULL");
  params.push(version, now, memberId);
  const where = hasLedgerCol(entity) ? " WHERE id = ? AND ledger_id = ?" : " WHERE id = ?";
  params.push(id);
  if (hasLedgerCol(entity)) params.push(ledgerId);
  db.prepare("UPDATE " + entity + " SET " + sets.join(", ") + where).run(...params);
  return version;
}

/**
 * Tombstone a row with a fresh version.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} entity
 * @param {string} ledgerId
 * @param {string} id
 * @param {string | null} memberId
 * @param {string} now
 * @returns {number} version
 */
export function tombstoneRow(db, entity, ledgerId, id, memberId, now) {
  const version = logChange(db, ledgerId, entity, id, "delete", memberId, now);
  db.prepare("UPDATE " + entity + " SET deleted_at = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?")
    .run(now, version, now, memberId, id, ledgerId);
  return version;
}
