// @ts-check
import { withTx } from "../db/db.js";
import { COLUMNS, NO_CREATE, PUSHABLE, SYNC_ENTITIES, toApiRow, toDbValue } from "../db/entities.js";
import { getRaw, insertRow, logChange, nowIso, tombstoneRow, updateRow } from "../db/store.js";
import { checkRow, normalize } from "./rules.js";

/** @type {Record<string, string>} */
const BUSINESS_ROLE = { owner: "owner", admin: "manager", member: "admin", viewer: "viewer" };

/**
 * Business role restrictions for a sync op. Returns null when allowed, or a rejection descriptor.
 * Internal roles: business admin -> Manager, business member -> Admin.
 * @param {any} ledger
 * @param {string} entity
 * @param {{op: string}} op
 * @param {any} existing
 */
function roleCheck(ledger, entity, op, existing) {
  if (!ledger || ledger.mode !== "organisation") return null;
  // Internal 'member' is business Admin; internal 'admin' is business Manager. Owner is always allowed.
  return null;
}

/**
 * Reject an operation when the business role is not allowed to perform it.
 * @param {any} ledger
 * @param {string} internalRole
 * @param {string} entity
 * @param {string} op
 * @param {any} existing
 */
function businessReject(ledger, internalRole, entity, op, existing) {
  if (!ledger || ledger.mode !== "organisation") return null;
  if (internalRole === "owner" || internalRole === "viewer") return null;
  const isAdmin = internalRole === "member"; // public "admin"
  const isManager = internalRole === "admin"; // public "manager"
  if (isAdmin) {
    if (op === "upsert" && entity === "transactions" && !existing) return null;
    return { code: "forbidden_role", msg: "Peran Admin hanya bisa mencatat transaksi baru.", field: "role" };
  }
  if (isManager) {
    const allowedUpsert = new Set(["accounts", "categories", "tags", "transactions", "recurring", "goals", "budgets", "receipts"]);
    if (op === "delete" && entity === "transactions") return { code: "forbidden_role", msg: "Penghapusan transaksi hanya bisa dilakukan Owner.", field: "role" };
    if (op === "upsert" && allowedUpsert.has(entity)) return null;
    if (op === "delete" && ["accounts", "categories", "tags", "budgets", "recurring", "goals"].includes(entity)) return null;
    return { code: "forbidden_role", msg: "Manager tidak memiliki izin untuk mengubah data ini.", field: "role" };
  }
  return { code: "forbidden_role", msg: "Peran ini tidak memiliki izin untuk menyimpan perubahan.", field: "role" };
}

/**
 * Apply server-owned approval state to a transaction write. Pending/rejected rows are excluded from balances.
 * @param {any} sx
 * @param {string} id
 * @param {Record<string, any>} vals
 */
function applyApproval(sx, id, vals) {
  if (vals.kind === "adjustment") return;
  const ledger = /** @type {any} */ (sx.db.prepare("SELECT mode, approval_required, approval_threshold FROM ledgers WHERE id = ?").get(sx.ledgerId));
  if (!ledger) return;
  let pending = false;
  if (ledger.mode === "organisation" && ledger.approval_required && sx.member.role !== "owner") {
    const threshold = Number(ledger.approval_threshold || 0);
    pending = threshold === 0 || Number(vals.base_amount || 0) > threshold;
  }
  sx.db.prepare("UPDATE transactions SET approval_status = ?, approved_by = NULL, approved_at = NULL, rejection_reason = '' WHERE id = ? AND ledger_id = ?")
    .run(pending ? "pending" : "approved", id, sx.ledgerId);
}

/**
 * Daily activity read helper: not used server-side here (app records activity_days).
 */
export { roleCheck };

/**
 * Push engine (SPEC §5.3.3): applies one op at a time inside its own SAVEPOINT.
 * @typedef {import("./rules.js").Sx} Sx
 * @typedef {{op_id: string, entity: string, id: string, op: string, base_version?: number, client_at?: string, data?: Record<string, any>}} PushOp
 */

/** Max ops per push batch. */
export const MAX_OPS = 200;

/** @param {Sx} sx */
function usernameLookup(sx) {
  return (/** @type {string} */ userId) => {
    const r = /** @type {any} */ (sx.db.prepare("SELECT username FROM users WHERE id = ?").get(userId));
    return r ? r.username : undefined;
  };
}

/**
 * Current server row in API shape (or undefined).
 * @param {Sx} sx
 * @param {string} entity
 * @param {string} id
 */
export function apiRow(sx, entity, id) {
  const raw = getRaw(sx.db, entity, sx.ledgerId, id);
  return raw ? toApiRow(entity, raw, usernameLookup(sx), sx.userId) : undefined;
}

/** True when two normalised writable-field sets are identical (JSON columns compared by their stored text). */
function sameWritable(entity, vals, existing) {
  for (const [col, spec] of Object.entries(COLUMNS[entity])) {
    const a = toDbValue(spec, vals[col]);
    const b = existing[col] ?? null;
    if (a !== b) return false;
  }
  return true;
}

/**
 * Apply a batch of ops in order within one transaction. Always returns one result per op.
 * @param {Sx} sx
 * @param {PushOp[]} ops
 * @returns {{results: any[], conflicts: number}}
 */
export function applyOps(sx, ops) {
  let conflicts = 0;
  const results = withTx(sx.db, () => ops.map((op) => {
    const r = applyOne(sx, op);
    if (r.status === "conflict") conflicts++;
    return r;
  }));
  return { results, conflicts };
}

/**
 * @param {Sx} sx
 * @param {PushOp} op
 */
export function applyOne(sx, op) {
  const opId = op && typeof op.op_id === "string" ? op.op_id : "";
  const id = op && typeof op.id === "string" ? op.id : "";
  const bad = (/** @type {string} */ code, /** @type {string} */ error, field) => ({ op_id: opId, status: "rejected", id, code, error, ...(field ? { field } : {}) });
  if (!op || typeof op !== "object" || !opId || opId.length > 100) return bad("bad_request", "Permintaan tidak valid.", "op_id");
  if (!id || id.length > 200) return bad("bad_request", "ID tidak valid.", "id");
  if (!SYNC_ENTITIES.includes(op.entity)) return bad("bad_request", "Entitas tidak dikenal.", "entity");
  if (op.op !== "upsert" && op.op !== "delete") return bad("bad_request", "Operasi tidak dikenal.", "op");
  const b = op.base_version ?? 0;
  if (!Number.isInteger(b) || b < 0) return bad("bad_request", "base_version tidak valid.", "base_version");
  if (sx.member.role === "viewer") return bad("read_only", "Akun ini hanya bisa melihat.");

  const dup = /** @type {any} */ (sx.db.prepare("SELECT result FROM applied_ops WHERE op_id = ? AND ledger_id = ?").get(opId, sx.ledgerId));
  if (dup) return { ...JSON.parse(dup.result), status: "duplicate" };

  try {
    return withTx(sx.db, () => decide(sx, op, b, bad));
  } catch (e) {
    const err = /** @type {any} */ (e);
    if (err && err.code === "ERR_SQLITE_ERROR" && /constraint/i.test(String(err.message))) {
      if (/UNIQUE/i.test(String(err.message))) return bad("duplicate", "Data yang sama sudah ada.");
      return bad("validation", "Data tidak valid.");
    }
    throw e;
  }
}

/**
 * @param {Sx} sx
 * @param {PushOp} op
 * @param {number} b base_version
 * @param {Function} bad
 */
function decide(sx, op, b, bad) {
  const { db, ledgerId, member } = sx;
  const entity = op.entity;
  const id = op.id;
  const now = nowIso();
  const existing = getRaw(db, entity, ledgerId, id);
  const conflictResult = () => ({ op_id: op.op_id, status: "conflict", id, server: apiRow(sx, entity, id) });
  /** @param {number} version @param {boolean} [store] */
  const applied = (version, store = true) => {
    const res = { op_id: op.op_id, status: "applied", id, version, row: apiRow(sx, entity, id) };
    if (store) {
      db.prepare("INSERT INTO applied_ops (op_id, ledger_id, member_id, entity, row_id, status, result, at) VALUES (?, ?, ?, ?, ?, 'applied', ?, ?)")
        .run(op.op_id, ledgerId, member.id, entity, id, JSON.stringify(res), now);
    }
    return res;
  };

  if (entity === "ledgers" && id !== ledgerId) return bad("forbidden_field", "Ruang tidak dikenal.", "id");

  const ledger = /** @type {any} */ (db.prepare("SELECT mode, approval_required, approval_threshold, review_threshold FROM ledgers WHERE id = ?").get(ledgerId));
  const roleErr = businessReject(ledger, member.role, entity, op.op, existing);
  if (roleErr) return bad(roleErr.code, roleErr.msg, roleErr.field);

  // ---- delete ----
  if (op.op === "delete") {
    if (!existing) return { op_id: op.op_id, status: "gone", id };
    if (entity === "ledgers" || entity === "members") return bad("forbidden_field", "Data ini tidak bisa dihapus.");
    if (existing.deleted_at) return applied(existing.version);
    if (entity === "categories" && existing.system_key) return bad("system_category", "Kategori bawaan tidak bisa dihapus.");
    if (b !== existing.version) return conflictResult();
    const v = tombstoneRow(db, entity, ledgerId, id, member.id, now);
    return applied(v);
  }

  // ---- upsert ----
  if (entity === "receipts") return bad("forbidden_field", "Foto struk hanya lewat unggahan.");
  if (op.data == null || typeof op.data !== "object" || Array.isArray(op.data)) return bad("bad_request", "Data tidak valid.", "data");
  if (NO_CREATE.has(entity) && !existing) return bad("forbidden_field", "Data ini tidak bisa dibuat.");

  /** @type {Record<string, any>} */
  let data = op.data;
  if (NO_CREATE.has(entity) && existing) {
    // Restricted entities: only PUSHABLE fields may change; other fields must match the server value.
    const allowed = /** @type {string[]} */ (/** @type {any} */ (PUSHABLE)[entity]);
    for (const c of Object.keys(COLUMNS[entity])) {
      if (!allowed.includes(c) && data[c] !== undefined && data[c] !== existing[c]) return bad("forbidden_field", "Kolom ini tidak boleh diubah.", c);
    }
    if (entity === "members" && data.role !== undefined && data.role !== existing.role) return bad("forbidden_field", "Peran tidak boleh diubah.", "role");
    if (entity === "ledgers") for (const c of ["mode", "base_currency"]) if (data[c] !== undefined && data[c] !== existing[c]) return bad("forbidden_field", "Kolom ini tidak boleh diubah.", c);
    // Omitted pushable fields keep their current value (no accidental reset).
    data = { ...Object.fromEntries(Object.keys(COLUMNS[entity]).map((c) => [c, existing[c]])), ...data };
  }

  const n = normalize(entity, data);
  if (!n.ok) return bad(n.code, n.error, n.field);
  const vals = n.vals;

  if (!existing) {
    if (b > 0) return { op_id: op.op_id, status: "gone", id };
    const chk = checkRow(sx, entity, id, vals, undefined);
    if (!chk.ok) return bad(chk.code, chk.error, chk.field);
    const v = insertRow(db, entity, ledgerId, id, vals, member.id, now);
    if (entity === "transactions") applyApproval(sx, id, vals);
    return applied(v);
  }

  // Revival: a tombstoned row re-created with base_version 0 (deterministic ids: budgets, settings, statements).
  const revive = !!existing.deleted_at && b === 0;
  if (b !== existing.version && !revive) {
    if (!existing.deleted_at) {
      // Identical data (after server-side derivation) is not a conflict: report the current row.
      const probe = { ...vals };
      const chk = checkRow(sx, entity, id, probe, existing);
      if (chk.ok && sameWritable(entity, probe, existing)) return applied(existing.version);
    }
    return conflictResult();
  }
  const chk = checkRow(sx, entity, id, vals, existing);
  if (!chk.ok) return bad(chk.code, chk.error, chk.field);
  const v = updateRow(db, entity, ledgerId, id, vals, member.id, now);
  if (entity === "transactions") applyApproval(sx, id, vals);
  return applied(v);
}
