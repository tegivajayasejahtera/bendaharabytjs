// @ts-check
import { sendJson } from "../http/respond.js";
import { loadLedger, todayFor } from "./data.js";
import { monthReport } from "../domain/report.js";
import { formatCompact } from "../domain/format.js";
import { monthOf } from "../domain/date.js";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/**
 * Launcher widget payload (SPEC §2.3): flat object, ≤ 4 Indonesian keys, < 2 KB.
 * @param {any} app
 * @param {string} ledgerId
 */
export function buildSummary(app, ledgerId) {
  const { db, cfg } = app;
  const ledger = /** @type {any} */ (db.prepare("SELECT setup_completed_at FROM ledgers WHERE id = ?").get(ledgerId));
  if (!ledger || !ledger.setup_completed_at) return { Status: "Belum diatur" };
  const today = todayFor(db, ledgerId, cfg.tz);
  const month = monthOf(today);
  const data = loadLedger(db, ledgerId);
  const rep = monthReport(data, month, today);
  const monthName = MONTHS_SHORT[Number(month.slice(5)) - 1];
  /** @type {Record<string, string>} */
  const out = { ["Pengeluaran " + monthName]: formatCompact(rep.expense) };
  if (rep.budgets.items.length) out["Sisa anggaran"] = formatCompact(rep.budgets.remaining);
  out["Tagihan 7 hari"] = rep.due_7d.count ? rep.due_7d.count + " (" + formatCompact(rep.due_7d.amount) + ")" : "0";
  out["Saldo kas"] = formatCompact(rep.cash_balance);
  return out;
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerSummary(router, app) {
  router.add("GET", "/api/summary.json", (/** @type {any} */ c) => {
    sendJson(c.res, 200, buildSummary(app, c.ident.ledgerId));
  });
}
