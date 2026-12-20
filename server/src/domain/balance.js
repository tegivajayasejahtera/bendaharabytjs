// @ts-check
import { rateAt } from "./rates.js";
import { exponent } from "./currency.js";
import { roundHalfAway } from "./money.js";

/**
 * Account balance derivation over live transaction rows. Pure ESM.
 * tx rows are the full transaction shape (kind, account_id, to_account_id,
 * amount, to_amount, date, deleted_at).
 */

const isLive = (tx) => !tx.deleted_at;

/**
 * Account balance in the account's currency (minor units) as of end of date d.
 * @param {{id: string, currency: string, opening_balance: number, opening_date?: string}} account
 * @param {object[]} txs live transaction rows
 * @param {string} [date] YYYY-MM-DD (default: far future -> all)
 * @returns {number}
 */
export function balance(account, txs, date) {
  // An account's opening_balance counts only from its opening_date (a past month-end must not
  // include an account that did not exist yet); date=null/undefined means "now" -> always count.
  const od = account.opening_date;
  let b = od && date && date < od ? 0 : (account.opening_balance || 0);
  for (const tx of txs) {
    if (!isLive(tx)) continue;
    if (date && tx.date > date) continue;
    const aid = account.id;
    if (tx.kind === "income" && tx.account_id === aid) b += tx.amount;
    else if (tx.kind === "expense" && tx.account_id === aid) b -= tx.amount;
    else if (tx.kind === "transfer") {
      if (tx.account_id === aid) b -= tx.amount;
      if (tx.to_account_id === aid) b += tx.to_amount || tx.amount;
    } else if (tx.kind === "adjustment" && tx.account_id === aid) b += tx.amount;
  }
  return b;
}

/**
 * Account balance converted to base (IDR) minor units, or null if the rate is unknown.
 * @param {{id: string, currency: string, opening_balance: number}} account
 * @param {object[]} txs
 * @param {{code: string, date: string, rate: number}[]} rates
 * @param {string} [date]
 * @returns {number | null}
 */
export function balanceBase(account, txs, rates, date) {
  const b = balance(account, txs, date);
  const r = rateAt(rates, account.currency, date || "9999-12-31");
  if (r === null) return null;
  return roundHalfAway((b / Math.pow(10, exponent(account.currency))) * r);
}

/**
 * Saldo kas = non-archived cash/bank/ewallet (include_in_total) + credit-card balances.
 * @param {object[]} accounts
 * @param {object[]} txs
 * @param {{code: string, date: string, rate: number}[]} rates
 * @param {string} date
 * @returns {number}
 */
export function cashTotal(accounts, txs, rates, date) {
  let total = 0;
  for (const a of accounts) {
    if (a.deleted_at) continue;
    if (a.archived) continue;
    if (a.kind === "credit_card") {
      const bb = balanceBase(a, txs, rates, date);
      if (bb !== null) total += bb;
      continue;
    }
    if (["cash", "bank", "ewallet"].includes(a.kind) && (a.include_in_total ?? 1)) {
      const bb = balanceBase(a, txs, rates, date);
      if (bb !== null) total += bb;
    }
  }
  return total;
}

/**
 * Total assets (all non-deleted asset accounts, including archived) in base currency.
 * @param {object[]} accounts
 * @param {object[]} txs
 * @param {{code: string, date: string, rate: number}[]} rates
 * @param {string} date
 * @returns {number}
 */
export function assetsTotal(accounts, txs, rates, date) {
  const ASSET_KINDS = ["cash", "bank", "ewallet", "loan_receivable"];
  let total = 0;
  for (const a of accounts) {
    if (a.deleted_at) continue;
    if (!ASSET_KINDS.includes(a.kind)) continue;
    const bb = balanceBase(a, txs, rates, date);
    if (bb !== null) total += bb;
  }
  return total;
}

/**
 * Net-worth series: last day of the previous 11 months + today (12 points).
 * @param {object[]} accounts all accounts (archived included)
 * @param {object[]} txs
 * @param {{code: string, date: string, rate: number}[]} rates
 * @param {string} today YYYY-MM-DD
 * @param {number} months number of points (default 12)
 * @returns {{date: string, assets: number, liabilities: number, net: number}[]}
 */
export function netWorthSeries(accounts, txs, rates, today, months) {
  const n = months || 12;
  const live = accounts.filter((a) => !a.deleted_at);
  const ASSET_KINDS = ["cash", "bank", "ewallet", "loan_receivable"];
  const LIAB_KINDS = ["credit_card", "loan_payable"];
  // Build the list of month-end dates going back n-1 months, ending at today.
  const points = [];
  const [y, m] = today.slice(0, 7).split("-").map(Number);
  const dates = [];
  for (let i = n - 1; i >= 1; i--) {
    const d = new Date(y, m - i, 0); // last day of the month i months before today's month
    dates.push(d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"));
  }
  dates.push(today); // final point is today, not month-end
  for (const d of dates) {
    let assets = 0, liab = 0;
    for (const a of live) {
      const bb = balanceBase(a, txs, rates, d);
      if (bb === null) continue;
      if (ASSET_KINDS.includes(a.kind)) assets += bb;
      else if (LIAB_KINDS.includes(a.kind)) liab += -bb; // shown positive
    }
    points.push({ date: d, assets, liabilities: liab, net: assets - liab });
  }
  return points;
}
