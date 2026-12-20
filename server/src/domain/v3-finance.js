// @ts-check
// Bendahara v3 finance helpers: payday cycle periods, 50/30/20 budget roll-up, safe-to-spend,
// month-end projection and a transparent 0–100 financial health score. Pure ESM (server + web).
import { budgetMonth } from "./budget.js";

const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
const utc = (/** @type {string} */ d) => { const [y, m, dd] = d.split("-").map(Number); return Date.UTC(y, m - 1, dd); };
const iso = (/** @type {number} */ ms) => { const d = new Date(ms); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); };
const daysInMonth = (/** @type {number} */ y, /** @type {number} */ m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));

/**
 * Financial period (payday cycle) containing a date.
 * startDay 1 => calendar month. startDay 25 => 25th to 24th of next month.
 * @param {string} date YYYY-MM-DD
 * @param {number} [startDay]
 * @returns {{start: string, end: string, monthKey: string, days: number, elapsedDays: number, remainingDays: number}}
 */
export function periodFor(date, startDay = 1) {
  const sd = clamp(Math.trunc(Number(startDay) || 1), 1, 28);
  const [y0, m0, d0] = date.split("-").map(Number);
  let sy = y0, sm = m0;
  const startOf = (/** @type {number} */ y, /** @type {number} */ m) => Date.UTC(y, m - 1, Math.min(sd, daysInMonth(y, m)));
  if (d0 < Math.min(sd, daysInMonth(y0, m0))) {
    sm = m0 - 1;
    if (sm === 0) { sm = 12; sy -= 1; }
  }
  const startMs = startOf(sy, sm);
  let ny = sy, nm = sm + 1;
  if (nm === 13) { nm = 1; ny += 1; }
  const endMs = startOf(ny, nm) - 86400000;
  const start = iso(startMs), end = iso(endMs);
  const days = Math.round((endMs - startMs) / 86400000) + 1;
  const elapsedDays = clamp(Math.round((utc(date) - startMs) / 86400000) + 1, 1, days);
  return { start, end, monthKey: start.slice(0, 7), days, elapsedDays, remainingDays: Math.max(1, days - elapsedDays + 1), daysAfterToday: Math.max(0, days - elapsedDays) };
}

/** Map a date to its cycle budget month key. */
export function cycleMonthKey(date, startDay = 1) {
  return periodFor(date, startDay).monthKey;
}

/**
 * Budget roll-up for a payday cycle. Re-keys every transaction to its cycle month and delegates
 * to budgetMonth, so carry-over keeps working across cycles.
 * @param {{budgets:any[], categories:any[], txs:any[]}} ctx
 * @param {string} monthKey cycle start month
 * @param {number} startDay
 * @param {number} [alertPct]
 */
export function budgetMonthCycle(ctx, monthKey, startDay, alertPct = 80) {
  if (!startDay || startDay <= 1) return budgetMonth(ctx, monthKey, alertPct);
  const txs = ctx.txs.map((t) => ({ ...t, date: cycleMonthKey(t.date, startDay) + "-01" }));
  return budgetMonth({ budgets: ctx.budgets, categories: ctx.categories, txs }, monthKey, alertPct);
}

/**
 * Cashflow totals for a date range.
 * @param {any[]} txs
 * @param {string} from
 * @param {string} to
 */
export function rangeTotals(txs, from, to) {
  let income = 0, expense = 0;
  for (const t of txs) {
    if (t.deleted_at) continue;
    if ((t.approval_status ?? "approved") !== "approved") continue;
    if (t.date < from || t.date > to) continue;
    if (t.kind === "income") income += t.base_amount || 0;
    else if (t.kind === "expense") expense += t.base_amount || 0;
  }
  return { income, expense, net: income - expense, savingsRate: income > 0 ? (income - expense) / income : 0 };
}

/** 50/30/20 split of an income amount (rounded to whole units). */
export function split503020(income) {
  const inc = Math.max(0, Number(income) || 0);
  const need = Math.round(inc * 0.5);
  const want = Math.round(inc * 0.3);
  return { need, want, saving: Math.max(0, inc - need - want), income: inc };
}

/**
 * Plain-language safe-to-spend and month-end projection for a period and budget.
 * @param {{txs:any[], budgets:any[], categories:any[], period:any, today:string, startDay:number, alertPct?:number}} input
 */
export function safeToSpend(input) {
  const { txs, budgets, categories, period, today, startDay } = input;
  const alertPct = input.alertPct ?? 80;
  const totals = rangeTotals(txs, period.start, period.end);
  const b = budgetMonthCycle({ budgets, categories, txs }, period.monthKey, startDay, alertPct);
  const budgeted = b.totals.available;
  const spentAgainstBudget = b.totals.spent;
  const remainingBudget = budgeted > 0 ? Math.max(0, budgeted - spentAgainstBudget) : 0;
  const dailyAvg = totals.expense / Math.max(1, period.elapsedDays);
  const projected = Math.round(totals.expense + dailyAvg * period.daysAfterToday);
  const safePerDay = budgeted > 0 ? Math.floor(remainingBudget / Math.max(1, period.daysAfterToday + 1)) : 0;
  const overBudget = budgeted > 0 && totals.expense > budgeted;
  const overspend = budgeted > 0 ? Math.max(0, totals.expense - budgeted) : 0;
  return {
    period, totals,
    budget: { available: budgeted, spent: spentAgainstBudget, remaining: remainingBudget, percentUsed: budgeted > 0 ? spentAgainstBudget / budgeted : 0, overBudget, overspend },
    projectedExpense: projected,
    projectedRemaining: totals.income - projected,
    safePerDay,
    dailyAverage: Math.round(dailyAvg),
    daysLeft: period.daysAfterToday + 1,
    status: budgeted === 0 ? "no_budget" : overBudget ? "over" : spentAgainstBudget / budgeted >= alertPct / 100 ? "warn" : "ok",
  };
}

/**
 * Group spending and caps into 50/30/20 buckets (Kebutuhan / Keinginan / Tabungan).
 * Categories without budget_group fall back to "need".
 */
export function budgetGroups(budgetSummary, categories, txs, from, to) {
  const cats = new Map(categories.map((c) => [c.id, c]));
  const out = {
    need: { spent: 0, budget: 0, items: [] },
    want: { spent: 0, budget: 0, items: [] },
    saving: { spent: 0, budget: 0, items: [] },
  };
  let unbudgeted = 0;
  for (const t of txs) {
    if (t.kind !== "expense" || (t.approval_status ?? "approved") !== "approved" || t.deleted_at) continue;
    if (t.date < from || t.date > to) continue;
    const c = t.category_id ? cats.get(t.category_id) : null;
    const g = c && ["need", "want", "saving"].includes(c.budget_group) ? c.budget_group : "need";
    out[g].spent += t.base_amount || 0;
  }
  let totalBudget = 0;
  for (const item of budgetSummary.items || []) {
    if (item.effective == null) { unbudgeted++; continue; }
    const c = cats.get(item.category_id);
    const g = c && ["need", "want", "saving"].includes(c.budget_group) ? c.budget_group : "need";
    out[g].budget += item.available;
    out[g].items.push({ category_id: item.category_id, name: c?.name || "Kategori", spent: item.spent, budget: item.available, remaining: item.remaining, pct: item.pct, status: item.status });
    totalBudget += item.available;
  }
  return { groups: out, totalBudget, unbudgeted };
}

/**
 * Transparent 0–100 financial health score with a breakdown for the UI.
 * @param {{income:number, expense:number, liabilities:number, assets:number, emergencyMonths:number, budgetCount:number, overBudgetCount:number, emergencyTargetMonths?:number}} input
 */
export function healthScore(input) {
  const target = Math.max(1, input.emergencyTargetMonths ?? 3);
  const inc = Math.max(0, input.income || 0);
  const exp = Math.max(0, input.expense || 0);
  const savingsRate = inc > 0 ? (inc - exp) / inc : (exp > 0 ? -1 : 0);
  const savings = Math.round(clamp(savingsRate / 0.2, 0, 1) * 40);
  const cashflow = inc > exp ? 15 : inc > 0 && exp <= inc * 1.1 ? 8 : 0;
  const totalWealth = Math.max(0, input.assets) + Math.max(0, input.liabilities);
  const debtRatio = totalWealth > 0 ? clamp(input.liabilities / totalWealth, 0, 1) : 0;
  const debt = Math.round((1 - clamp(debtRatio / 0.5, 0, 1)) * 20);
  const emergency = Math.round(clamp((input.emergencyMonths || 0) / target, 0, 1) * 15);
  const budgetAdherence = input.budgetCount > 0 ? Math.round((1 - clamp(input.overBudgetCount / input.budgetCount, 0, 1)) * 10) : 5;
  const score = clamp(savings + cashflow + debt + emergency + budgetAdherence, 0, 100);
  const label = score >= 80 ? "Sehat" : score >= 60 ? "Cukup" : score >= 40 ? "Perlu perhatian" : "Kritis";
  return {
    score, label,
    breakdown: { savings, cashflow, debt, emergency, budgetAdherence },
    metrics: { savingsRate, debtRatio, income: inc, expense: exp, totalWealth },
  };
}

/**
 * Fixed-asset value after depreciation.
 * @param {{purchase_value:number, purchase_date:string, current_value?:number|null, depreciation_method?:string, depreciation_rate?:number, useful_life_months?:number|null, ownership_share?:number}} a
 * @param {string} today
 */
export function assetValue(a, today) {
  const purchase = Math.max(0, a.purchase_value || 0);
  const months = Math.max(0, Math.round((utc(today) - utc(a.purchase_date || today)) / (86400000 * 30.4375)));
  const years = months / 12;
  let value;
  if (a.current_value != null) value = a.current_value;
  else if (!a.depreciation_method || a.depreciation_method === "none") value = purchase;
  else if (a.depreciation_method === "straight_line") {
    value = a.useful_life_months ? purchase * (1 - Math.min(1, months / a.useful_life_months)) : purchase * (1 - ((a.depreciation_rate || 0) / 100) * years);
  } else {
    value = purchase * Math.pow(1 - clamp((a.depreciation_rate || 0) / 100, 0, 1), years);
  }
  value = Math.max(0, Math.round(value));
  const share = clamp(a.ownership_share ?? 100, 0, 100);
  return { value, family_value: Math.round((value * share) / 100), elapsed_months: months, share };
}
