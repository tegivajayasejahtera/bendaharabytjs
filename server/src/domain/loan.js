// @ts-check
import { addDays, lastDayOfMonth } from "./date.js";
import { balance } from "./balance.js";
import { roundHalfAway } from "./money.js";

/**
 * Loan instalment schedule + payment split (SPEC §4.5). Pure ESM.
 * @typedef {{id: string, account_id: string, direction: string, principal: number, annual_rate: number,
 *   method: string, term_months: number|null, instalment: number|null, due_day: number, start_date: string,
 *   first_instalment_no: number, closed_at?: string|null, deleted_at: string|null}} Loan
 * @typedef {{id?: string, kind: string, loan_id: string|null, instalment_no: number|null, account_id: string,
 *   to_account_id: string|null, amount: number, to_amount: number|null, date: string, deleted_at: string|null}} Tx
 * @typedef {{k: number, dueDate: string, instalment: number, principal: number, interest: number,
 *   balanceAfter: number, status: "lunas"|"telat"|"segera"|"akan_datang"|"sebelum_dicatat", paidTxId: string|null}} ScheduleRow
 */

function pad2(n) { return String(n).padStart(2, "0"); }
function addMonthsYm(y, m, k) {
  const total = y * 12 + (m - 1) + k;
  return { y: Math.floor(total / 12), m: (total % 12) + 1 };
}

/** Number of instalments: explicit term, else derived from the authoritative instalment. */
function termOf(loan) {
  if (loan.term_months != null) return loan.term_months;
  const A = loan.instalment || 1;
  const P = loan.principal;
  if (loan.method === "annuity") {
    // Simulate amortisation with the given payment (an instalment that never beats the interest is capped).
    const r = (loan.annual_rate || 0) / 100 / 12;
    let bal = P;
    let k = 0;
    while (bal > 0 && k < 600) {
      const interest = roundHalfAway(bal * r);
      const principal = Math.max(1, A - interest);
      bal -= principal;
      k++;
    }
    return k;
  }
  return Math.max(1, Math.ceil(P / A));
}

/**
 * Full instalment schedule for a loan.
 *  - annuity: A = instalment ?? round(P·r/(1−(1+r)^−n)); interest_k = round(bal·r); principal_k = A − interest_k; last absorbs the balance.
 *  - flat:    interest_k = round(P·rate/12); principal_k = round(P/n); last absorbs rounding.
 *  - none:    interest 0; principal_k = instalment ?? round(P/n); last absorbs rounding.
 * Status: lunas (a live principal transfer exists), sebelum_dicatat (k < first_instalment_no),
 * telat (due < today), segera (due within 7 days), akan_datang.
 * @param {Loan} loan
 * @param {Tx[]} txs live transaction rows
 * @param {string} today YYYY-MM-DD
 * @returns {ScheduleRow[]}
 */
export function schedule(loan, txs, today) {
  if (loan.deleted_at) return [];
  const P = loan.principal;
  const rate = loan.annual_rate || 0;
  const r = rate / 100 / 12;
  const n = termOf(loan);
  const method = loan.method || "none";
  const first = loan.first_instalment_no || 1;
  const dueDay = loan.due_day || 1;
  const [sy, sm] = loan.start_date.slice(0, 7).split("-").map(Number);
  const soon = addDays(today, 7);

  const annuityPayment = method === "annuity"
    ? (loan.instalment ?? (r === 0 ? roundHalfAway(P / n) : roundHalfAway((P * r) / (1 - Math.pow(1 + r, -n)))))
    : 0;

  /** @type {ScheduleRow[]} */
  const rows = [];
  let bal = P;
  for (let k = 1; k <= n; k++) {
    const last = k === n;
    let interest = 0;
    let principal = 0;
    if (method === "annuity") {
      interest = roundHalfAway(bal * r);
      principal = last ? bal : Math.max(0, annuityPayment - interest);
    } else if (method === "flat") {
      interest = roundHalfAway((P * rate) / 100 / 12);
      principal = last ? bal : roundHalfAway(P / n);
    } else {
      principal = last ? bal : (loan.instalment ?? roundHalfAway(P / n));
    }
    principal = Math.min(principal, bal);
    let instalment;
    if (method === "annuity") instalment = last ? principal + interest : annuityPayment;
    else instalment = loan.instalment ?? principal + interest;
    bal -= principal;

    const { y: dy, m: dm } = addMonthsYm(sy, sm, k);
    const dueDate = dy + "-" + pad2(dm) + "-" + pad2(Math.min(dueDay, lastDayOfMonth(dy, dm)));

    // The principal transfer carries the payment; its interest child shares loan_id/instalment_no.
    const paidTx = txs.find((tx) => !tx.deleted_at && tx.kind === "transfer" && tx.loan_id === loan.id && tx.instalment_no === k);
    /** @type {ScheduleRow["status"]} */
    let status;
    if (paidTx) status = "lunas";
    else if (k < first) status = "sebelum_dicatat";
    else if (dueDate < today) status = "telat";
    else if (dueDate <= soon) status = "segera";
    else status = "akan_datang";

    rows.push({ k, dueDate, instalment, principal, interest, balanceAfter: bal, status, paidTxId: paidTx ? (paidTx.id ?? null) : null });
  }
  return rows;
}

/**
 * Split a payment amount into principal and interest for instalment k.
 * @param {Loan} loan
 * @param {number} k instalment number (1-based)
 * @param {number} amount total payment in minor units
 * @returns {{principal: number, interest: number}}
 */
export function splitPayment(loan, k, amount) {
  const row = schedule(loan, [], "9999-12-31").find((x) => x.k === k);
  if (!row) return { principal: amount, interest: 0 };
  const interest = Math.min(row.interest, amount);
  return { principal: amount - interest, interest };
}

/**
 * Remaining balance for a loan = |account balance| (the schedule is the plan, the account is the truth).
 * @param {Loan} loan
 * @param {object} account
 * @param {Tx[]} txs
 * @returns {number}
 */
export function remaining(loan, account, txs) {
  return Math.abs(balance(/** @type {any} */ (account), txs));
}
