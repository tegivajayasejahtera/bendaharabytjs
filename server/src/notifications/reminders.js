// @ts-check
// In-app reminder builder: bills/recurring, shared schedule, DCA plans and pending approvals.
// Pure data assembly over the current database; no HTTP and no push side effects.
import { addDays, addMonths, isoWeekday, lastDayOfMonth } from "../domain/date.js";
import { dueItems } from "../domain/recurrence.js";
import { toApiRow } from "../db/entities.js";

/** Default reminder horizon for GET /api/reminders (days ahead). */
export const REMINDER_HORIZON_DAYS = 14;
/** Push notifications only cover reminders due within this many days. */
export const PUSH_HORIZON_DAYS = 2;
/** Overdue bills older than this are not repeated in reminders. */
export const OVERDUE_LOOKBACK_DAYS = 60;

/** @param {string} d */
const pad2 = (d) => String(d).padStart(2, "0");

/**
 * Calendar-day distance from a to b (b - a), timezone-free.
 * @param {string} a YYYY-MM-DD
 * @param {string} b YYYY-MM-DD
 */
export function daysBetween(a, b) {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** @param {number} daysLeft @param {string} kind */
export function reminderPriority(daysLeft, kind) {
  if (kind === "approval") return 1;
  if (daysLeft < 0) return 0;
  if (daysLeft === 0) return 1;
  if (daysLeft <= 3) return 2;
  return 3;
}

/**
 * Next DCA due date on or after today (monthly: day_of_month clamped to month length;
 * weekly: ISO weekday 1..7). Pure; assumes the plan is active and not deleted.
 * @param {{frequency: string, day_of_month?: number|null, weekday?: number|null}} plan
 * @param {string} today YYYY-MM-DD
 * @returns {string} YYYY-MM-DD
 */
export function nextDcaDate(plan, today) {
  if (plan.frequency === "weekly") {
    const wd = Number(plan.weekday) >= 1 && Number(plan.weekday) <= 7 ? Number(plan.weekday) : 1;
    const delta = (wd - isoWeekday(today) + 7) % 7;
    return addDays(today, delta);
  }
  const dom = Number(plan.day_of_month) >= 1 && Number(plan.day_of_month) <= 31 ? Number(plan.day_of_month) : 1;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  let cand = today.slice(0, 7) + "-" + pad2(Math.min(dom, lastDayOfMonth(y, m)));
  if (cand < today) {
    const nextMonth = addMonths(today, 1);
    const ny = Number(nextMonth.slice(0, 4));
    const nm = Number(nextMonth.slice(5, 7));
    cand = nextMonth.slice(0, 7) + "-" + pad2(Math.min(dom, lastDayOfMonth(ny, nm)));
  }
  return cand;
}

/**
 * Build sorted reminders for one space and member.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {{ledgerId: string, memberId: string, today: string, horizonDays?: number}} opts
 * @returns {any[]}
 */
export function buildReminders(db, opts) {
  const { ledgerId, memberId, today } = opts;
  const horizonDays = opts.horizonDays ?? REMINDER_HORIZON_DAYS;
  const ledger = /** @type {any} */ (db.prepare("SELECT id, mode, base_currency, approval_required FROM ledgers WHERE id = ? AND deleted_at IS NULL").get(ledgerId));
  if (!ledger) return [];
  const member = memberId
    ? /** @type {any} */ (db.prepare("SELECT id, role FROM members WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL").get(memberId, ledgerId))
    : null;
  const baseCurrency = ledger.base_currency || "IDR";
  const horizonEnd = addDays(today, horizonDays);
  const overdueStart = addDays(today, -OVERDUE_LOOKBACK_DAYS);
  /** @type {any[]} */
  const items = [];

  // ---- Bills: recurring rules, credit-card statements and loan instalments (same math as /tagihan) ----
  const live = (/** @type {string} */ table) =>
    /** @type {any[]} */ (db.prepare("SELECT * FROM " + table + " WHERE ledger_id = ? AND deleted_at IS NULL").all(ledgerId))
      .map((r) => toApiRow(table, { ...r }));
  const accounts = live("accounts");
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const recurring = live("recurring");
  const ruleById = new Map(recurring.map((r) => [r.id, r]));
  const loans = live("loans");
  const loanById = new Map(loans.map((l) => [l.id, l]));
  const txs = /** @type {any[]} */ (db.prepare(
    "SELECT * FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'approved'",
  ).all(ledgerId)).map((r) => toApiRow("transactions", { ...r }));
  const due = dueItems(
    /** @type {any} */ ({ recurring, accounts, txs, cardStatements: live("card_statements"), loans }),
    today,
    horizonDays,
  );
  for (const d of due) {
    if (d.date < overdueStart || d.date > horizonEnd) continue;
    const daysLeft = daysBetween(today, d.date);
    const status = d.date < today ? "overdue" : d.date === today ? "today" : "upcoming";
    const base = {
      kind: "bill",
      detail: "",
      date: d.date,
      days_left: daysLeft,
      link: "/tagihan",
      priority: reminderPriority(daysLeft, "bill"),
      amount: Number(d.amount || 0),
      currency: d.currency || baseCurrency,
      status,
    };
    if (d.type === "recurring") {
      const rule = ruleById.get(d.ref_id);
      items.push({
        ...base,
        id: "bill:recurring:" + d.ref_id + ":" + d.date,
        subtype: "recurring",
        title: rule?.name || d.title || "",
        detail: rule?.note || "",
        account_id: rule?.account_id || null,
      });
    } else if (d.type === "card") {
      const acc = accById.get(d.ref_id);
      const group = d.group || null;
      items.push({
        ...base,
        id: "bill:card:" + d.ref_id + ":" + d.date,
        subtype: "card",
        title: group ? String(group).toUpperCase() : (acc?.name || d.title || ""),
        account_id: d.ref_id,
        group,
        min_payment: null,
      });
    } else if (d.type === "loan") {
      const loan = loanById.get(d.ref_id);
      items.push({
        ...base,
        id: "bill:loan:" + d.ref_id + ":" + d.k + ":" + d.date,
        subtype: "loan",
        title: loan?.counterparty || "",
        detail: loan?.note || "",
        instalment_no: d.k,
        loan_id: d.ref_id,
        account_id: loan?.account_id || null,
      });
    }
  }

  // ---- Shared schedule events in the next N days (today included) ----
  const scheduleRows = /** @type {any[]} */ (db.prepare(
    "SELECT s.*, m.display_name AS member_name FROM schedule_events s " +
    "LEFT JOIN members m ON m.id = s.member_id AND m.ledger_id = s.ledger_id " +
    "WHERE s.ledger_id = ? AND s.deleted_at IS NULL AND s.date >= ? AND s.date <= ? " +
    "ORDER BY s.date ASC, COALESCE(s.start_time, '') ASC, s.created_at ASC, s.id ASC",
  ).all(ledgerId, today, horizonEnd));
  for (const r of scheduleRows) {
    const daysLeft = daysBetween(today, r.date);
    items.push({
      id: "schedule:" + r.id + ":" + r.date,
      kind: "schedule",
      subtype: "event",
      title: r.title || "",
      detail: r.note || "",
      date: r.date,
      days_left: daysLeft,
      link: "/jadwal",
      priority: reminderPriority(daysLeft, "schedule"),
      start_time: r.start_time ?? null,
      end_time: r.end_time ?? null,
      member_id: r.member_id ?? null,
      member_name: r.member_name ?? null,
      estimated_amount: Number(r.estimated_amount || 0),
      currency: baseCurrency,
    });
  }

  // ---- DCA plans with a due/next date inside the horizon ----
  const plans = /** @type {any[]} */ (db.prepare(
    "SELECT d.*, i.name AS investment_name, i.symbol AS investment_symbol FROM dca_plans d " +
    "LEFT JOIN investments i ON i.id = d.investment_id AND i.ledger_id = d.ledger_id AND i.deleted_at IS NULL " +
    "WHERE d.ledger_id = ? AND d.deleted_at IS NULL AND d.active = 1 ORDER BY d.created_at ASC, d.id ASC",
  ).all(ledgerId));
  for (const p of plans) {
    const next = nextDcaDate(p, today);
    if (next > horizonEnd) continue;
    const daysLeft = daysBetween(today, next);
    items.push({
      id: "dca:" + p.id + ":" + next,
      kind: "dca",
      subtype: p.frequency,
      title: p.name || "",
      detail: p.note || p.investment_name || "",
      date: next,
      days_left: daysLeft,
      link: "/aset",
      priority: reminderPriority(daysLeft, "dca"),
      amount: Number(p.amount || 0),
      currency: baseCurrency,
      frequency: p.frequency,
      day_of_month: p.day_of_month ?? null,
      weekday: p.weekday ?? null,
      investment_id: p.investment_id ?? null,
      investment_name: p.investment_name ?? null,
      investment_symbol: p.investment_symbol ?? null,
    });
  }

  // ---- Pending approvals: only owners in business spaces can act, and never their own ----
  if (ledger.mode === "organisation" && member?.role === "owner") {
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT t.*, mb.display_name AS member_name, cat.name AS category_name, acc.name AS account_name " +
      "FROM transactions t " +
      "LEFT JOIN members mb ON mb.id = t.member_id AND mb.ledger_id = t.ledger_id " +
      "LEFT JOIN categories cat ON cat.id = t.category_id AND cat.ledger_id = t.ledger_id " +
      "LEFT JOIN accounts acc ON acc.id = t.account_id AND acc.ledger_id = t.ledger_id " +
      "WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.approval_status = 'pending' " +
      "AND (t.created_by IS NULL OR t.created_by <> ?) AND (t.member_id IS NULL OR t.member_id <> ?) " +
      "ORDER BY t.date ASC, t.created_at ASC, t.id ASC LIMIT 200",
    ).all(ledgerId, member.id, member.id));
    for (const t of rows) {
      const daysLeft = daysBetween(today, t.date);
      items.push({
        id: "approval:tx:" + t.id,
        kind: "approval",
        subtype: "transaction",
        title: (t.note || "").trim() || t.category_name || "",
        detail: t.account_name || "",
        date: t.date,
        days_left: daysLeft,
        link: "/persetujuan",
        priority: reminderPriority(daysLeft, "approval"),
        amount: Number(t.amount || 0),
        currency: t.currency || baseCurrency,
        base_amount: Number(t.base_amount || 0),
        transaction_id: t.id,
        member_id: t.member_id ?? null,
        member_name: t.member_name ?? null,
        category_name: t.category_name ?? null,
        account_name: t.account_name ?? null,
      });
    }
  }

  const KIND_ORDER = { bill: 0, approval: 1, schedule: 2, dca: 3 };
  items.sort((a, b) =>
    (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
    ((KIND_ORDER[/** @type {keyof typeof KIND_ORDER} */ (a.kind)] ?? 9) - (KIND_ORDER[/** @type {keyof typeof KIND_ORDER} */ (b.kind)] ?? 9)) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return items;
}
