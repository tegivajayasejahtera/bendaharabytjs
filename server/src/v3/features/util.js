// @ts-check
// Shared validation, date and HTTP helpers for v3 REST feature routes.
import { ApiError, badRequest } from "../../http/errors.js";
import { addDays } from "../../domain/date.js";

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** @param {unknown} s */
export function isValidDate(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** @param {unknown} v @param {string} field */
export function dateField(v, field = "date") {
  if (typeof v !== "string" || !isValidDate(v)) throw badRequest("Tanggal harus YYYY-MM-DD yang valid.", field);
  return v;
}

/** @param {unknown} v @param {string} field @param {string} [label] */
export function timeField(v, field, label = "Jam") {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !TIME_RE.test(v)) throw badRequest(label + " harus HH:MM.", field);
  return v;
}

/** @param {unknown} v @param {string} field @param {{min?: number, max?: number, label?: string, trim?: boolean}} [o] */
export function text(v, field, o = {}) {
  const { min = 0, max = 500, label = "Teks", trim = true } = o;
  if (typeof v !== "string") throw badRequest(label + " harus berupa teks.", field);
  if (min >= 1 && v.trim().length < min) throw badRequest(label + " wajib diisi.", field);
  if (v.length > max || v.trim().length > max) throw badRequest(label + " maksimal " + max + " karakter.", field);
  return trim ? v.trim() : v;
}

/** @param {unknown} v @param {string} field @param {{min?: number, max?: number, label?: string}} [o] */
export function int(v, field, o = {}) {
  const { min = null, max = null, label = "Nilai" } = o;
  if (typeof v !== "number" || !Number.isInteger(v) || !Number.isSafeInteger(v)) throw badRequest(label + " harus bilangan bulat.", field);
  if (min !== null && v < min) throw badRequest(label + " minimal " + min + ".", field);
  if (max !== null && v > max) throw badRequest(label + " maksimal " + max + ".", field);
  return v;
}

/** @param {unknown} v @param {string} field @param {{min?: number, max?: number, label?: string, exclusiveMin?: boolean}} [o] */
export function num(v, field, o = {}) {
  const { min = null, max = null, label = "Nilai", exclusiveMin = false } = o;
  if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest(label + " harus berupa angka.", field);
  if (min !== null && (exclusiveMin ? v <= min : v < min)) throw badRequest(label + (exclusiveMin ? " harus lebih dari " : " minimal ") + min + ".", field);
  if (max !== null && v > max) throw badRequest(label + " maksimal " + max + ".", field);
  return v;
}

/** @param {unknown} v @param {string} field @param {string} [label] */
export function bool(v, field, label = "Nilai") {
  if (typeof v === "boolean") return v;
  if (v === 0 || v === 1) return v === 1;
  throw badRequest(label + " harus true atau false.", field);
}

/** @param {Record<string, any>} body @param {string} key */
export function has(body, key) {
  return !!body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
}

/** @param {Record<string, any>} body */
export function bodyOf(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Permintaan tidak valid.");
  return body;
}

/** Reject viewers from mutating routes. @param {any} c */
export function requireWriter(c) {
  if (c.ident.member.role === "viewer") throw new ApiError(403, "read_only", "Akun ini hanya bisa melihat.");
}

/** Business-only endpoints. @param {any} c */
export function requireOrg(c) {
  if (c.ident.ledger.mode !== "organisation") throw badRequest("Fitur ini hanya untuk ruang Bisnis.");
}

/** @param {any} c */
export function isOwner(c) {
  return c.ident.member.role === "owner";
}

/**
 * Live row of a ledger-scoped table. Table names are internal constants only.
 * @param {any} db
 * @param {string} table
 * @param {string} ledgerId
 * @param {string} id
 */
export function liveRow(db, table, ledgerId, id) {
  return /** @type {any} */ (db.prepare("SELECT * FROM " + table + " WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(id, ledgerId));
}

/** @param {any} db @param {string} ledgerId @param {string} id */
export function liveMember(db, ledgerId, id) {
  return /** @type {any} */ (db.prepare("SELECT * FROM members WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(id, ledgerId));
}

/** @param {any} db @param {string} ledgerId @param {string} id */
export function liveAccount(db, ledgerId, id) {
  return /** @type {any} */ (db.prepare("SELECT * FROM accounts WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(id, ledgerId));
}

/** @param {any} db @param {string} ledgerId @param {string} id */
export function liveInvestment(db, ledgerId, id) {
  return liveRow(db, "investments", ledgerId, id);
}

/** @param {number} n */
export const round2 = (n) => Math.round(n * 100) / 100;
/** @param {number} n */
export const roundTo = (n, d = 8) => { const f = Math.pow(10, d); return Math.round(n * f) / f; };

/** @param {string} from @param {string} to */
export function elapsedMonths(from, to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let m = (ty - fy) * 12 + (tm - fm);
  if (td < fd) m -= 1;
  return Math.max(0, m);
}

/** Add an ISO date string helper for streak math (YYYY-MM-DD). @param {string} d @param {number} n */
export { addDays };

/**
 * Fetch JSON with a bounded timeout. Non-2xx responses throw.
 * @param {string} url
 * @param {{timeoutMs?: number, headers?: Record<string, string>}} [o]
 */
export async function fetchJson(url, o = {}) {
  const { timeoutMs = 8000, headers = {} } = o;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "Bendahara/3.0", ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return await res.json();
}

/** @param {any} db @param {string} key */
export function readCache(db, key) {
  const r = /** @type {any} */ (db.prepare("SELECT value, fetched_at FROM price_cache WHERE cache_key = ?").get(key));
  if (!r) return null;
  try { return { value: JSON.parse(r.value), fetched_at: r.fetched_at }; } catch { return null; }
}

/** @param {any} db @param {string} key @param {unknown} value @param {string} at */
export function writeCache(db, key, value, at) {
  db.prepare("INSERT INTO price_cache (cache_key, value, fetched_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at")
    .run(key, JSON.stringify(value), at);
}
