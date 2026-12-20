// @ts-check
import { lastDayOfMonth } from "./date.js";
import { balance } from "./balance.js";

/**
 * Credit-card bill computation. Pure ESM.
 * @typedef {{id: string, name?: string, kind: string, currency: string, credit_limit: number|null, limit_group?: string|null,
 *   statement_day: number|null, due_day: number|null, min_payment_pct: number, min_payment_floor: number}} CardAccount
 * @typedef {{kind: string, account_id: string, to_account_id: string|null, amount: number, to_amount: number|null, date: string, deleted_at: string|null}} Tx
 * @typedef {{account_id: string, period_end: string, amount: number, min_payment: number|null, due_date: string, deleted_at: string|null}} CardStatement
 */

function pad2(n) { return String(n).padStart(2, "0"); }
function dateOf(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }

/** Statement (cetak) date for a given year/month given statement_day S. */
function stmtDate(y, m, S) {
  const last = lastDayOfMonth(y, m);
  return dateOf(y, m, Math.min(S, last));
}

function toDate(d) { const [y,m,dd] = d.split("-").map(Number); return new Date(y, m-1, dd); }

/**
 * Compute a credit-card account's bill state as of today.
 * @param {CardAccount} account
 * @param {Tx[]} txs live transaction rows
 * @param {CardStatement[]} cardStatements
 * @param {string} today YYYY-MM-DD
 * @returns {{lastClose: string|null, prevClose: string|null, dueDate: string|null, statementAmount: number, paid: number, outstanding: number, minPayment: number, unbilled: number, available: number|null, status: "lunas"|"telat"|"belum"|"tanpa_tagihan"}}
 */
export function cardBill(account, txs, cardStatements, today) {
  const S = account.statement_day || 1;
  const D = account.due_day || 1;
  const t = toDate(today);

  // Find the latest statement date < today.
  let lastClose = null;
  let y = t.getFullYear();
  let m = t.getMonth() + 1;
  // Check current and previous month for a close before today.
  for (let back = 0; back < 2; back++) {
    const yy = m - back < 1 ? y - 1 : y;
    const mm = m - back < 1 ? 12 : m - back;
    const sd = stmtDate(yy, mm, S);
    if (toDate(sd) < t) { lastClose = sd; break; }
  }
  // prevClose = one month before lastClose.
  let prevClose = null;
  if (lastClose) {
    const [ly, lm] = lastClose.split("-").map(Number);
    const py = lm === 1 ? ly - 1 : ly;
    const pm = lm === 1 ? 12 : lm - 1;
    prevClose = stmtDate(py, pm, S);
  }

  // dueDate = first date > lastClose with day = min(D, lastDay(month)).
  let dueDate = null;
  if (lastClose) {
    // Candidate due dates: the statement month itself (when due_day > statement_day), then the next months.
    let [ly, lm] = lastClose.split("-").map(Number);
    for (let i = 0; i < 4; i++) {
      const last = lastDayOfMonth(ly, lm);
      const dd = dateOf(ly, lm, Math.min(D, last));
      if (toDate(dd) > toDate(lastClose)) { dueDate = dd; break; }
      lm = lm === 12 ? 1 : lm + 1;
      ly = lm === 1 ? ly + 1 : ly;
    }
  }

  const override = cardStatements.find((cs) => !cs.deleted_at && cs.account_id === account.id && cs.period_end === lastClose) || null;

  const statementAmount = override ? override.amount : (lastClose ? Math.max(0, -balance(account, txs, lastClose)) : 0);
  const paid = txs
    .filter((tx) => !tx.deleted_at && tx.kind === "transfer" && tx.to_account_id === account.id && tx.date > (lastClose || "0000-00-00") && tx.date <= today)
    .reduce((s, tx) => s + (tx.to_amount || tx.amount), 0);
  const outstanding = Math.max(0, statementAmount - paid);
  const pct = account.min_payment_pct ?? 10;
  const floor = account.min_payment_floor ?? 0;
  const minPayment = override?.min_payment ?? Math.min(statementAmount, Math.max(Math.round(statementAmount * pct / 100), floor));
  const unbilled = txs
    .filter((tx) => !tx.deleted_at && (tx.kind === "expense" || tx.kind === "transfer") && tx.account_id === account.id && tx.date > (lastClose || "0000-00-00") && tx.date <= today)
    .reduce((s, tx) => s + tx.amount, 0);
  const bal = balance(account, txs, today);
  const available = account.credit_limit != null ? account.credit_limit + bal : null;

  let status;
  if (!lastClose && outstanding === 0 && unbilled === 0) status = "tanpa_tagihan";
  else if (outstanding === 0) status = "lunas";
  else if (dueDate && toDate(dueDate) < t) status = "telat";
  else status = "belum";

  return { lastClose, prevClose, dueDate, statementAmount, paid, outstanding, minPayment, unbilled, available, status };
}

// ---------------------------------------------------------------- shared limit group (migration 003)

const liveCards = (cards) => (Array.isArray(cards) ? cards : []).filter((c) => c && !c.deleted_at);
const sumOf = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);

/**
 * Shared pool limit: the largest non-null credit_limit of the cards in the group.
 * The example user enters Rp 5.000.000 once for his three BCA cards, so every grouped row may carry it.
 * @param {{credit_limit: number|null}[]} cards cards of one limit_group
 * @returns {number} 0 when no card has a limit
 */
export function groupLimit(cards) {
  let limit = 0;
  for (const c of liveCards(cards)) {
    const l = Number(c.credit_limit);
    if (Number.isFinite(l) && l > limit) limit = l;
  }
  return limit;
}

/**
 * Current pooled usage as of today. outstanding = what each card owes now
 * (positive = owed, i.e. what that card has drawn from the shared pool).
 * available is reported raw: groupLimit - used, negative when the pool is over its limit.
 * @param {CardAccount[]} cards cards of one limit_group
 * @param {Tx[]} txs live transaction rows
 * @param {string} today YYYY-MM-DD
 * @returns {{limit: number, used: number, available: number, overLimit: boolean, perCard: {account_id: string, name: string, outstanding: number}[]}}
 */
export function groupUsage(cards, txs, today) {
  const live = liveCards(cards);
  const perCard = live.map((c) => {
    const owed = -balance(c, /** @type {any[]} */ (txs), today);
    return { account_id: c.id, name: c.name || "", outstanding: Math.max(0, owed) };
  });
  const used = sumOf(perCard, "outstanding");
  const limit = groupLimit(live);
  return { limit, used, available: limit - used, overLimit: used > limit, perCard };
}

/**
 * Combined statement for a shared-limit group (one monthly statement, one payment).
 * statementAmount = sum of each card's own statement (each card keeps its own printed amount);
 * paid = sum of transfers to any card of the group; carried = outstanding remainder of that
 * statement, which the next statement keeps carrying (no interest/revolving maths).
 * @param {CardAccount[]} cards cards of one limit_group
 * @param {Tx[]} txs live transaction rows
 * @param {CardStatement[]} cardStatements
 * @param {string} today YYYY-MM-DD
 * @returns {{limit: number, used: number, available: number, statementAmount: number, paid: number, outstanding: number,
 *   dueDate: string|null, lastClose: string|null, status: "lunas"|"telat"|"belum_lunas"|"tanpa_tagihan", carried: number,
 *   perCard: {account_id: string, name: string, statementAmount: number, used: number, paid: number}[]}}
 */
export function groupBill(cards, txs, cardStatements, today) {
  const live = liveCards(cards);
  const usage = groupUsage(live, txs, today);
  const usageById = new Map(usage.perCard.map((r) => [r.account_id, r]));
  const bills = live.map((c) => ({ card: c, bill: cardBill(c, /** @type {any[]} */ (txs), cardStatements, today) }));
  const statementAmount = bills.reduce((s, b) => s + b.bill.statementAmount, 0);
  const paid = bills.reduce((s, b) => s + b.bill.paid, 0);
  const outstanding = Math.max(0, statementAmount - paid);
  const dueDate = bills.map((b) => b.bill.dueDate).filter(Boolean).sort()[0] || null;
  const lastClose = bills.map((b) => b.bill.lastClose).filter(Boolean).sort().pop() || null;
  const t = toDate(today);

  let status;
  if (!live.length) status = "tanpa_tagihan";
  else if (outstanding === 0) status = "lunas";
  else if (dueDate && toDate(dueDate) < t) status = "telat";
  else status = "belum_lunas";

  return {
    limit: usage.limit,
    used: usage.used,
    available: usage.available,
    statementAmount,
    paid,
    outstanding,
    dueDate,
    lastClose,
    status,
    // Remainder of this statement not paid yet; carried into the next combined statement.
    carried: outstanding,
    perCard: bills.map((b) => ({
      account_id: b.card.id,
      name: b.card.name || "",
      statementAmount: b.bill.statementAmount,
      used: usageById.get(b.card.id)?.outstanding ?? 0,
      paid: b.bill.paid,
    })),
  };
}
