// @ts-check
import { addDays, addMonths, isoWeekday, lastDayOfMonth } from "./date.js";
import { cardBill, groupBill } from "./card.js";
import { schedule } from "./loan.js";

/**
 * Recurrence rule occurrence generation + due-list. Pure ESM.
 * @typedef {{id: string, name: string, kind: string, amount: number, account_id: string,
 *   to_account_id: string|null, category_id: string|null, member_id: string|null, note: string,
 *   freq: string, interval: number, day_of_month: number|null, weekday: number|null,
 *   month_of_year: number|null, start_date: string, end_date: string|null, remind_days: number,
 *   skipped_dates: string[], active: number, deleted_at: string|null}} Rule
 */

const isLive = (r) => !r.deleted_at;

/**
 * All occurrences of a rule between from and to (inclusive).
 * @param {Rule} rule
 * @param {string} from YYYY-MM-DD
 * @param {string} to YYYY-MM-DD
 * @returns {string[]} date strings
 */
export function occurrences(rule, from, to) {
  if (!isLive(rule) || !rule.active) return [];
  const start = rule.start_date;
  const end = rule.end_date || "9999-12-31";
  const out = [];
  const push = (d) => {
    if (d >= start && d <= end && d >= from && d <= to) out.push(d);
  };
  const interval = rule.interval || 1;

  if (rule.freq === "daily") {
    let d = start;
    let guard = 0;
    while (d <= to && d <= end && guard++ < 100000) {
      push(d);
      d = addDays(d, interval);
    }
  } else if (rule.freq === "weekly") {
    const wd = rule.weekday || 1;
    // First date >= start with ISO weekday = wd.
    let d = start;
    let guard = 0;
    while (isoWeekday(d) !== wd && guard++ < 8) d = addDays(d, 1);
    while (d <= to && d <= end && guard++ < 100000) {
      push(d);
      d = addDays(d, 7 * interval);
    }
  } else if (rule.freq === "monthly") {
    const dom = rule.day_of_month || 1;
    let cur = start.slice(0, 7);
    let guard = 0;
    while (cur <= to.slice(0, 7) && guard++ < 10000) {
      const [y, m] = cur.split("-").map(Number);
      const last = lastDayOfMonth(y, m);
      const day = Math.min(dom, last);
      push(cur + "-" + String(day).padStart(2, "0"));
      cur = addMonths(cur + "-01", interval).slice(0, 7);
    }
  } else if (rule.freq === "yearly") {
    const moy = rule.month_of_year || 1;
    const dom = rule.day_of_month || 1;
    const startYear = Number(start.slice(0, 4));
    const endYear = Number(to.slice(0, 4));
    for (let y = startYear; y <= endYear; y += interval) {
      const last = lastDayOfMonth(y, moy);
      const day = Math.min(dom, last);
      push(String(y) + "-" + String(moy).padStart(2, "0") + "-" + String(day).padStart(2, "0"));
    }
  }
  return out;
}

/**
 * Due list (SPEC §4.5): unpaid, unskipped occurrences of active recurring rules, credit-card
 * statements with an outstanding amount, and unpaid loan instalments, with due date in
 * [today − 60, today + max(days, remind_days)] (rules use their own remind_days).
 * Status: telat (before today), hari_ini, akan_datang.
 * @param {{recurring: Rule[], accounts?: object[], txs: object[], cardStatements?: object[], loans?: object[]}} ctx
 * @param {string} today YYYY-MM-DD
 * @param {number} [days] horizon (default 7)
 * @returns {{type: "recurring"|"card"|"loan", ref_id: string, date: string, amount: number, currency: string, title: string, status: string, kind?: string, k?: number, direction?: string}[]}
 */
export function dueItems(ctx, today, days) {
  const horizon = days === undefined ? 7 : days;
  const { recurring, txs } = ctx;
  const accounts = /** @type {any[]} */ (ctx.accounts || []);
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const from = addDays(today, -60);
  const to = addDays(today, Math.max(7, horizon));
  const statusOf = (d) => (d < today ? "telat" : d === today ? "hari_ini" : "akan_datang");
  const out = [];

  for (const rule of recurring) {
    if (!isLive(rule) || !rule.active) continue;
    const remind = Math.max(horizon, rule.remind_days || 0);
    const occs = occurrences(rule, from, addDays(today, remind));
    const cur = (accById.get(rule.account_id) || {}).currency || "IDR";
    for (const d of occs) {
      const paid = txs.some((t) => !t.deleted_at && t.recurring_id === rule.id && t.occurrence_date === d);
      const skipped = (rule.skipped_dates || []).includes(d);
      if (paid || skipped) continue;
      out.push({ type: "recurring", ref_id: rule.id, date: d, amount: rule.amount, currency: cur, title: rule.name, status: statusOf(d), kind: rule.kind });
    }
  }

  // Cards that share a limit pool also share one statement, so the due list shows ONE bill per
  // group (Amendment A4, 2026-12-11); ungrouped cards keep one item each.
  const groupsSeen = new Set();
  const liveCards = accounts.filter((a) => !a.deleted_at && !a.archived && a.kind === "credit_card");
  for (const a of liveCards) {
    const group = (a.limit_group ?? "").trim();
    if (group) {
      if (groupsSeen.has(group)) continue;
      groupsSeen.add(group);
      const members = liveCards.filter((c) => (c.limit_group ?? "").trim() === group);
      const bill = /** @type {any} */ (groupBill(members, /** @type {any[]} */ (txs), /** @type {any[]} */ (ctx.cardStatements || []), today));
      if (!bill.dueDate || bill.outstanding <= 0) continue;
      if (bill.dueDate < from || bill.dueDate > to) continue;
      out.push({
        type: "card", ref_id: a.id, date: bill.dueDate, amount: bill.outstanding, currency: a.currency,
        title: "Tagihan gabungan " + group.toUpperCase(), status: statusOf(bill.dueDate), group
      });
      continue;
    }
    const bill = cardBill(a, /** @type {any[]} */ (txs), /** @type {any[]} */ (ctx.cardStatements || []), today);
    if (!bill.dueDate || bill.outstanding <= 0) continue;
    if (bill.dueDate < from || bill.dueDate > to) continue;
    out.push({ type: "card", ref_id: a.id, date: bill.dueDate, amount: bill.outstanding, currency: a.currency, title: a.name, status: statusOf(bill.dueDate) });
  }

  for (const loan of /** @type {any[]} */ (ctx.loans || [])) {
    if (loan.deleted_at || loan.closed_at) continue;
    const acc = accById.get(loan.account_id);
    if (acc && (acc.deleted_at || acc.archived)) continue;
    for (const row of schedule(loan, /** @type {any[]} */ (txs), today)) {
      if (row.status === "lunas" || row.status === "sebelum_dicatat") continue;
      if (row.dueDate < from || row.dueDate > to) continue;
      out.push({
        type: "loan", ref_id: loan.id, date: row.dueDate, amount: row.instalment,
        currency: acc ? acc.currency : "IDR", title: (loan.counterparty || "Pinjaman") + " #" + row.k,
        status: statusOf(row.dueDate), k: row.k, direction: loan.direction,
      });
    }
  }

  out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.title < y.title ? -1 : 1));
  return out;
}
