// @ts-check
import { budgetMonth } from "./budget.js";
import { cashTotal } from "./balance.js";
import { monthRange } from "./date.js";
import { dueItems } from "./recurrence.js";
import { rateAt } from "./rates.js";
import { toBase } from "./money.js";

/**
 * Monthly report (§5.3.5). Pure ESM.
 * @typedef {object} ReportCtx
 * @property {object[]} accounts
 * @property {object[]} categories
 * @property {object[]} members
 * @property {object[]} txs
 * @property {object[]} budgets
 * @property {object[]} rates
 * @property {object[]} recurring
 * @property {object[]} cardStatements
 * @property {object[]} loans
 */

const live = (r) => !r.deleted_at;

/**
 * Compute the monthly report.
 * @param {ReportCtx} ctx
 * @param {string} month YYYY-MM
 * @param {string} today YYYY-MM-DD
 * @returns {{month: string, income: number, expense: number, net: number, by_category: {category_id: string|null, name: string, amount: number}[], by_member: {member_id: string|null, name: string, amount: number}[], budgets: {available: number, spent: number, remaining: number, items: {category_id: string, available: number|null, spent: number, pct: number, status: string}[]}, cash_balance: number, due_7d: {count: number, amount: number}}}
 */
export function monthReport(ctx, month, today) {
  const { from, to } = monthRange(month);
  const txs = ctx.txs.filter((t) => live(t) && t.date >= from && t.date <= to);

  let income = 0, expense = 0;
  for (const t of txs) {
    if (t.kind === "income") income += t.base_amount || 0;
    else if (t.kind === "expense") expense += t.base_amount || 0;
  }

  // by_category: expense tx grouped by level-1 category (roll children up).
  const parentOf = new Map();
  for (const c of ctx.categories) if (live(c)) parentOf.set(c.id, c.parent_id);
  const catMap = new Map();
  for (const t of txs) {
    if (t.kind !== "expense" || !t.category_id) continue;
    let cid = t.category_id;
    const p = parentOf.get(cid);
    if (p) cid = p;
    catMap.set(cid, (catMap.get(cid) || 0) + (t.base_amount || 0));
  }
  const by_category = [...catMap.entries()]
    .map(([cid, amt]) => ({ category_id: cid, name: (ctx.categories.find((c) => c.id === cid) || {}).name || "?", amount: amt }))
    .sort((a, b) => b.amount - a.amount);

  const memMap = new Map();
  for (const t of txs) {
    if (t.kind !== "expense") continue;
    memMap.set(t.member_id, (memMap.get(t.member_id) || 0) + (t.base_amount || 0));
  }
  const by_member = [...memMap.entries()]
    .map(([mid, amt]) => ({ member_id: mid, name: (ctx.members.find((m) => m.id === mid) || {}).display_name || "?", amount: amt }))
    .sort((a, b) => b.amount - a.amount);

  const bm = budgetMonth({ budgets: ctx.budgets, categories: ctx.categories, txs: ctx.txs }, month);
  const budgets = {
    available: bm.totals.available,
    spent: bm.totals.spent,
    remaining: bm.totals.remaining,
    items: bm.items.filter((i) => i.status !== "none").map((i) => ({ category_id: i.category_id, available: i.available, spent: i.spent, pct: i.pct, status: i.status })),
  };

  const cash_balance = cashTotal(ctx.accounts, ctx.txs, ctx.rates, today);

  const due = dueItems({ recurring: ctx.recurring, accounts: ctx.accounts, txs: ctx.txs, cardStatements: ctx.cardStatements, loans: ctx.loans }, today, 7);
  // Amounts are summed in IDR; items in a currency without a known rate are counted but contribute 0.
  const due_7d = {
    count: due.length,
    amount: due.reduce((s, d) => {
      const rate = rateAt(ctx.rates, d.currency, today);
      return s + (rate === null ? 0 : toBase(d.amount, d.currency, rate));
    }, 0),
  };

  return { month, income, expense, net: income - expense, by_category, by_member, budgets, cash_balance, due_7d };
}
