// @ts-check
import { toApiRow } from "../db/entities.js";
import { todayIn } from "../domain/date.js";

/**
 * Live rows of a ledger in API shape, plus the rates visible to it. Feeds the shared $domain functions.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 */
export function loadLedger(db, ledgerId) {
  const live = (/** @type {string} */ entity, order = "") =>
    /** @type {any[]} */ (db.prepare("SELECT * FROM " + entity + " WHERE ledger_id = ? AND deleted_at IS NULL" + order).all(ledgerId))
      .map((r) => toApiRow(entity, { ...r }));
  const members = /** @type {any[]} */ (db.prepare("SELECT * FROM members WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY sort, id").all(ledgerId))
    .map((r) => ({ ...r }));
  return {
    accounts: live("accounts", " ORDER BY sort, id"),
    categories: live("categories", " ORDER BY sort, id"),
    members,
    // Only approved transactions affect balances, reports and exports; pending/rejected live in approvals.
    txs: /** @type {any[]} */ (db.prepare("SELECT * FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'approved'").all(ledgerId)).map((r) => toApiRow("transactions", { ...r })),
    budgets: live("budgets"),
    recurring: live("recurring"),
    cardStatements: live("card_statements"),
    loans: live("loans"),
    goals: live("goals"),
    receipts: live("receipts"),
    tags: live("tags"),
    rates: ledgerRates(db, ledgerId),
  };
}

/**
 * Rates visible to a ledger: global auto rows plus the ledger's manual overrides; on the same
 * (date, code) the manual row wins (SPEC §5.3.6).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {{since?: string, codes?: string[] | null}} [filter]
 * @returns {{date: string, code: string, rate: number, source: string}[]}
 */
export function ledgerRates(db, ledgerId, filter = {}) {
  let sql = "SELECT ledger_id, date, code, rate, source FROM currency_rates WHERE ledger_id IN ('*', ?)";
  /** @type {any[]} */
  const params = [ledgerId];
  if (filter.since) { sql += " AND date >= ?"; params.push(filter.since); }
  if (filter.codes && filter.codes.length) {
    sql += " AND code IN (" + filter.codes.map(() => "?").join(",") + ")";
    params.push(...filter.codes);
  }
  sql += " ORDER BY date, code";
  /** @type {Map<string, any>} */
  const best = new Map();
  for (const r of /** @type {any[]} */ (db.prepare(sql).all(...params))) {
    const k = r.date + "|" + r.code;
    const prev = best.get(k);
    if (!prev || r.source === "manual") best.set(k, { date: r.date, code: r.code, rate: r.rate, source: r.source });
  }
  return [...best.values()];
}

/**
 * Ledger-wide setting value (parsed), or a default.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {string} key
 * @param {any} [fallback]
 */
export function ledgerSetting(db, ledgerId, key, fallback = null) {
  const r = /** @type {any} */ (db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ? AND deleted_at IS NULL").get(ledgerId, "L:" + key));
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}

/**
 * "Today" in the household time zone.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {string} fallbackTz
 */
export function todayFor(db, ledgerId, fallbackTz) {
  const tz = ledgerSetting(db, ledgerId, "timezone", fallbackTz) || fallbackTz;
  try { return todayIn(tz); } catch { return todayIn(fallbackTz); }
}
