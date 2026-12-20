// Pure, memoised wrappers over $domain with ledger-store snapshots (SPEC §7.3).
import { balance as dBalance, balanceBase as dBalanceBase, cashTotal as dCashTotal, assetsTotal as dAssetsTotal, netWorthSeries as dNetWorth } from '$domain/balance.js';
import { budgetMonth } from '$domain/budget.js';
import { dueItems } from '$domain/recurrence.js';
import { cardBill as dCardBill, groupBill as dGroupBill } from '$domain/card.js';
import { schedule as dSchedule } from '$domain/loan.js';
import { goalProgress as dGoalProgress } from '$domain/goal.js';
import { rateAt as dRateAt } from '$domain/rates.js';
import { addDays } from '$domain/date.js';
import { periodFor, budgetMonthCycle, rangeTotals, safeToSpend as dSafeToSpend, budgetGroups as dBudgetGroups, healthScore as dHealthScore, split503020 } from '$domain/v3-finance.js';
import { combineNetWorth, combinedWealthAssets, type CombinedNetWorthPoint, type WealthInputs } from '$lib/features/networth/combine';
import { ledger } from './ledger.svelte';
import { session } from './session.svelte';
import { wealth } from './wealth.svelte';
import type { CardGroupBill, CategoryKind, Transaction } from '$lib/api/types';

export type { CombinedNetWorthPoint } from '$lib/features/networth/combine';

let memoRev = -1;
let memoToday = '';
const memo = new Map<string, unknown>();

function cached<T>(key: string, fn: () => T): T {
  if (memoRev !== ledger.rev || memoToday !== session.today) {
    memo.clear();
    memoRev = ledger.rev;
    memoToday = session.today;
  }
  if (memo.has(key)) return memo.get(key) as T;
  const v = fn();
  memo.set(key, v);
  return v;
}

export function rateAt(code: string, date?: string): number | null {
  return dRateAt(ledger.rates, code, date ?? session.today);
}

export function balance(accountId: string, date?: string): number {
  return cached('bal:' + accountId + ':' + (date ?? ''), () => {
    const a = ledger.get('accounts', accountId);
    return a ? (dBalance(a, ledger.transactions, date) as number) : 0;
  });
}

export function balanceBase(accountId: string, date?: string): number | null {
  return cached('balb:' + accountId + ':' + (date ?? ''), () => {
    const a = ledger.get('accounts', accountId);
    return a ? (dBalanceBase(a, ledger.transactions, ledger.rates, date) as number | null) : 0;
  });
}

export function cashTotal(date?: string): number {
  return cached('cash:' + (date ?? ''), () => dCashTotal(ledger.accounts, ledger.transactions, ledger.rates, date ?? session.today) as number);
}

export function assetsTotal(date?: string): number {
  return cached('assets:' + (date ?? ''), () => dAssetsTotal(ledger.accounts, ledger.transactions, ledger.rates, date ?? session.today) as number);
}

export interface NetWorthPoint { date: string; assets: number; liabilities: number; net: number }
export function netWorthSeries(months = 12): NetWorthPoint[] {
  return cached('nw:' + months + ':' + session.today, () => dNetWorth(ledger.accounts, ledger.transactions, ledger.rates, session.today, months) as NetWorthPoint[]);
}

function wealthInputs(): WealthInputs {
  return {
    fixedFamilyTotal: wealth.fixedFamilyTotal,
    investmentMarketTotal: wealth.investmentMarketTotal,
    fixedAssets: wealth.assets,
    fixedAvailable: wealth.fixedAvailable,
    investmentAvailable: wealth.investmentAvailable
  };
}

/** Reactive fingerprint of the wealth store used in memo keys. */
function wealthKey(): string {
  return wealth.rev + ':' + wealth.fixedFamilyTotal + ':' + wealth.investmentMarketTotal + ':' + (wealth.fixedAvailable ? 1 : 0) + ':' + (wealth.investmentAvailable ? 1 : 0);
}

/**
 * Net worth including fixed assets and investments from the shared wealth store.
 * Historical points estimate fixed assets with assetValue() at each month-end and keep
 * investments at today's market value (flagged `estimated`); the latest point uses the
 * server summaries. Reads `wealth.rev` so derived callers react to wealth updates.
 */
export function netWorthCombined(months = 12): CombinedNetWorthPoint[] {
  const wkey = wealthKey();
  return cached('nwc:' + months + ':' + session.today + ':' + wkey, () => combineNetWorth(netWorthSeries(months), wealthInputs()));
}

export function monthTotals(month: string): { income: number; expense: number; net: number } {
  return cached('mt:' + month, () => {
    let income = 0;
    let expense = 0;
    for (const t of ledger.txByMonth(month)) {
      if (t.kind === 'income') income += t.base_amount;
      else if (t.kind === 'expense') expense += t.base_amount;
    }
    return { income, expense, net: income - expense };
  });
}

export interface CategoryTotal { category_id: string; amount: number; children: { category_id: string; amount: number }[] }

/** Level-1 category totals for a month with their level-2 children, largest first. */
export function byCategory(month: string, kind: CategoryKind = 'expense'): CategoryTotal[] {
  return cached('bc:' + month + ':' + kind, () => {
    const top = new Map<string, CategoryTotal>();
    for (const t of ledger.txByMonth(month)) {
      if (t.kind !== kind || !t.category_id) continue;
      const c = ledger.get('categories', t.category_id);
      const topId = c?.parent_id ?? t.category_id;
      let row = top.get(topId);
      if (!row) top.set(topId, (row = { category_id: topId, amount: 0, children: [] }));
      row.amount += t.base_amount;
      let ch = row.children.find((x) => x.category_id === t.category_id);
      if (!ch) row.children.push((ch = { category_id: t.category_id, amount: 0 }));
      ch.amount += t.base_amount;
    }
    const out = [...top.values()].sort((a, b) => b.amount - a.amount);
    for (const r of out) r.children.sort((a, b) => b.amount - a.amount);
    return out;
  });
}

export function byMember(month: string): { member_id: string; amount: number }[] {
  return cached('bm:' + month, () => {
    const m = new Map<string, number>();
    for (const t of ledger.txByMonth(month)) if (t.kind === 'expense') m.set(t.member_id, (m.get(t.member_id) ?? 0) + t.base_amount);
    return [...m.entries()].map(([member_id, amount]) => ({ member_id, amount })).sort((a, b) => b.amount - a.amount);
  });
}

/** Approved transactions inside the payday-cycle period for a report month token. */
export function cycleTransactions(month: string): Transaction[] {
  return cached('ctx:' + month + ':' + cycleStartDay(), () => {
    const p = budgetCycleFor(month).period;
    return ledger.transactions.filter((t) => t.date >= p.start && t.date <= p.end);
  });
}

/** Income/expense totals inside the payday-cycle period for a report month token. */
export function cycleMonthTotals(month: string): { income: number; expense: number; net: number } {
  return cached('cmt:' + month + ':' + cycleStartDay(), () => {
    let income = 0;
    let expense = 0;
    for (const t of cycleTransactions(month)) {
      if (t.kind === 'income') income += t.base_amount;
      else if (t.kind === 'expense') expense += t.base_amount;
    }
    return { income, expense, net: income - expense };
  });
}

/** Level-1 category totals for a payday-cycle period, mirroring byCategory(). */
export function cycleByCategory(month: string, kind: CategoryKind = 'expense'): CategoryTotal[] {
  return cached('cbc:' + month + ':' + kind + ':' + cycleStartDay(), () => {
    const top = new Map<string, CategoryTotal>();
    for (const t of cycleTransactions(month)) {
      if (t.kind !== kind || !t.category_id) continue;
      const c = ledger.get('categories', t.category_id);
      const topId = c?.parent_id ?? t.category_id;
      let row = top.get(topId);
      if (!row) top.set(topId, (row = { category_id: topId, amount: 0, children: [] }));
      row.amount += t.base_amount;
      let ch = row.children.find((x) => x.category_id === t.category_id);
      if (!ch) row.children.push((ch = { category_id: t.category_id, amount: 0 }));
      ch.amount += t.base_amount;
    }
    const out = [...top.values()].sort((a, b) => b.amount - a.amount);
    for (const r of out) r.children.sort((a, b) => b.amount - a.amount);
    return out;
  });
}

/** Expense per member inside a payday-cycle period. */
export function cycleByMember(month: string): { member_id: string; amount: number }[] {
  return cached('cbm:' + month + ':' + cycleStartDay(), () => {
    const m = new Map<string, number>();
    for (const t of cycleTransactions(month)) if (t.kind === 'expense') m.set(t.member_id, (m.get(t.member_id) ?? 0) + t.base_amount);
    return [...m.entries()].map(([member_id, amount]) => ({ member_id, amount })).sort((a, b) => b.amount - a.amount);
  });
}

export interface BudgetChildStatus {
  category_id: string;
  effective: number;
  spent: number;
  remaining: number;
  pct: number;
  status: 'ok' | 'warn' | 'over' | 'none';
}
export interface BudgetItem {
  category_id: string;
  /** Rolled-up cap: own cap + subcategory caps (null when nothing is capped). */
  effective: number | null;
  /** Cap set on the category itself (used by the edit form, never the rolled-up total). */
  own_effective: number | null;
  /** Sum of the caps set on this category's subcategories. */
  children_effective: number;
  carry: number;
  available: number | null;
  spent: number;
  remaining: number | null;
  pct: number;
  status: 'ok' | 'warn' | 'over' | 'none';
  /** Level-2 caps set under this category (feedback 10, 2026-12-12); never added to totals. */
  children?: BudgetChildStatus[];
}
export interface BudgetSummary { items: BudgetItem[]; totals: { available: number; spent: number; remaining: number } }

export function budgetSummary(month: string): BudgetSummary {
  return cached('bs:' + month, () =>
    budgetMonth(
      { budgets: ledger.budgets, categories: ledger.categories, txs: ledger.transactions },
      month,
      ledger.setting<number>('budget_alert_pct')
    ) as BudgetSummary
  );
}

export interface DueItem {
  type: 'recurring' | 'card' | 'loan';
  ref_id: string;
  date: string;
  amount: number;
  currency: string;
  title: string;
  status: string;
}
export function dueList(today = session.today, days = 7): DueItem[] {
  return cached('due:' + today + ':' + days, () =>
    dueItems(
      { recurring: ledger.recurring, accounts: ledger.accounts, txs: ledger.transactions, cardStatements: ledger.cardStatements, loans: ledger.loans },
      today,
      days
    ) as DueItem[]
  );
}

export function cardBill(accountId: string) {
  return cached('card:' + accountId + ':' + session.today, () => {
    const a = ledger.get('accounts', accountId);
    return a ? dCardBill(a, ledger.transactions, ledger.cardStatements, session.today) : null;
  });
}

/** Combined bill for the shared-limit group the account belongs to, or null for a per-card card. */
export function cardGroupBill(accountId: string): CardGroupBill | null {
  return cached('gbil:' + accountId + ':' + session.today, () => {
    const a = ledger.get('accounts', accountId);
    if (!a || a.kind !== 'credit_card' || !a.limit_group) return null;
    const cards = ledger.accounts.filter((c) => !c.deleted_at && c.kind === 'credit_card' && c.limit_group === a.limit_group);
    if (cards.length < 2) return null;
    return dGroupBill(cards, ledger.transactions, ledger.cardStatements, session.today) as CardGroupBill;
  });
}

export function loanSchedule(loanId: string) {
  return cached('loan:' + loanId + ':' + session.today, () => {
    const l = ledger.get('loans', loanId);
    return l ? (dSchedule(l, ledger.transactions, session.today) as { k: number; dueDate: string; instalment: number; principal: number; interest: number; balanceAfter: number; status: string; paidTxId: string | null }[]) : [];
  });
}

export function goalProgress(goalId: string) {
  return cached('goal:' + goalId + ':' + session.today, () => {
    const g = ledger.get('goals', goalId);
    return g ? dGoalProgress(g, { accounts: ledger.accounts, txs: ledger.transactions, rates: ledger.rates }, session.today) : null;
  });
}

/** Category ids this member used most in the last 30 days (level-1 and level-2), padded with defaults. */
export function frequentCategories(memberId: string, kind: CategoryKind, n = 7): string[] {
  return cached('fc:' + memberId + ':' + kind + ':' + n + ':' + session.today, () => {
    const pinned = ledger.setting<string[] | null>('quick_categories', true);
    const live = (id: string) => {
      const c = ledger.get('categories', id);
      return !!c && c.kind === kind && !c.archived;
    };
    if (pinned && pinned.length) return pinned.filter(live).slice(0, n);
    const from = addDays(session.today, -30);
    const counts = new Map<string, number>();
    for (const t of ledger.transactions) {
      if (t.date < from) break;
      if (t.kind !== kind || t.member_id !== memberId || !t.category_id || !live(t.category_id)) continue;
      counts.set(t.category_id, (counts.get(t.category_id) ?? 0) + 1);
    }
    const out = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    for (const c of ledger.categories) {
      if (out.length >= n) break;
      if (c.kind === kind && !c.parent_id && !c.archived && !out.includes(c.id)) out.push(c.id);
    }
    return out.slice(0, n);
  });
}

// ------------------------------------------------------------ v3 finance helpers

export function cycleStartDay(): number {
  const v = Number(ledger.setting<number>('cycle_start_day') || 1);
  return Number.isFinite(v) && v >= 1 && v <= 28 ? v : 1;
}

export interface BudgetCycleContext {
  /** True when the month token is the current calendar month (?m absent / current month). */
  isCurrent: boolean;
  period: { start: string; end: string; monthKey: string; days: number; elapsedDays: number; remainingDays: number; daysAfterToday: number };
  monthKey: string;
}

/**
 * Resolve a ui.month token to its payday cycle. The current calendar month token means the
 * active cycle (which may start in the previous month); any other token maps to the cycle
 * starting in that month. With cycle_start_day = 1 this is just the calendar month.
 */
export function budgetCycleFor(month: string): BudgetCycleContext {
  const isCurrent = month === session.currentMonth;
  const period = isCurrent ? currentPeriod() : periodOfMonth(month);
  return { isCurrent, period, monthKey: period.monthKey };
}

/** show_remaining: true => remaining ("Sisa") is the primary budget figure. */
export function showRemainingEnabled(): boolean {
  return ledger.setting<boolean>('show_remaining') === true;
}

/** warn_before_over: false suppresses warning toasts/badges/colours while keeping the numbers. */
export function warnBeforeOverEnabled(): boolean {
  return ledger.setting<boolean>('warn_before_over') !== false;
}

/** Period containing today for the active payday cycle. */
export function currentPeriod(): { start: string; end: string; monthKey: string; days: number; elapsedDays: number; remainingDays: number; daysAfterToday: number } {
  return cached('period:' + cycleStartDay() + ':' + session.today, () => periodFor(session.today, cycleStartDay()) as any);
}

/** Period whose cycle starts in the given YYYY-MM (for month navigation). */
export function periodOfMonth(month: string): { start: string; end: string; monthKey: string; days: number; elapsedDays: number; remainingDays: number; daysAfterToday: number } {
  const day = String(Math.min(28, cycleStartDay())).padStart(2, '0');
  const p = periodFor(month + '-' + day, cycleStartDay()) as any;
  const today = session.today;
  const elapsed = today < p.start ? 1 : today > p.end ? p.days : Math.min(p.days, Math.max(1, Math.round((Date.parse(today) - Date.parse(p.start)) / 86400000) + 1));
  return { ...p, elapsedDays: elapsed, remainingDays: Math.max(1, p.days - elapsed + 1), daysAfterToday: Math.max(0, p.days - elapsed) };
}

/** Income/expense totals inside the payday-cycle period for a month key. */
export function periodTotals(monthKey: string) {
  return cached('pt:' + monthKey + ':' + cycleStartDay(), () => {
    const p = periodOfMonth(monthKey);
    return rangeTotals(ledger.transactions, p.start, p.end);
  });
}

export function budgetSummaryCycle(monthKey: string): BudgetSummary {
  return cached('bsc:' + monthKey + ':' + cycleStartDay(), () =>
    budgetMonthCycle({ budgets: ledger.budgets, categories: ledger.categories, txs: ledger.transactions }, monthKey, cycleStartDay(), ledger.setting<number>('budget_alert_pct')) as BudgetSummary
  );
}

/** Safe-to-spend + month-end projection for the active period. */
export function safeToSpendNow() {
  return cached('safe:' + cycleStartDay() + ':' + session.today, () =>
    dSafeToSpend({ txs: ledger.transactions, budgets: ledger.budgets, categories: ledger.categories, period: currentPeriod(), today: session.today, startDay: cycleStartDay(), alertPct: ledger.setting<number>('budget_alert_pct') ?? 80 }) as any
  );
}

/** 50/30/20 groups for a cycle month. */
export function budgetGroupsFor(monthKey: string) {
  return cached('groups:' + monthKey + ':' + cycleStartDay(), () => {
    const period = periodOfMonth(monthKey);
    const bs = budgetSummaryCycle(monthKey);
    return dBudgetGroups(bs, ledger.categories, ledger.transactions, period.start, period.end) as any;
  });
}

export function split503020Now(income: number) {
  return split503020(income) as { need: number; want: number; saving: number; income: number };
}

/** Financial health score for the current cycle. */
export function healthNow() {
  const wkey = wealthKey();
  return cached('health:' + cycleStartDay() + ':' + session.today + ':' + wkey, () => {
    const period = currentPeriod();
    const totals = rangeTotals(ledger.transactions, period.start, period.end) as { income: number; expense: number; net: number };
    const bs = budgetSummaryCycle(period.monthKey);
    const items = bs.items.filter((i) => i.effective != null);
    const over = items.filter((i) => i.status === 'over').length;
    let liabilities = 0;
    let liquid = 0;
    for (const a of ledger.accounts) {
      if (a.deleted_at) continue;
      const bb = balanceBase(a.id) ?? 0;
      if (a.kind === 'loan_payable') liabilities += Math.max(0, -bb);
      else if (a.kind === 'credit_card') liabilities += Math.max(0, -bb);
      else if (['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived) liquid += Math.max(0, bb);
    }
    // Accounts assets + v3 fixed assets (server family_total) + investment market value.
    // The three sources never overlap: assetsTotal() only reads account kinds.
    const assets = combinedWealthAssets(assetsTotal(), wealthInputs());
    const emergencyMonths = liquid / Math.max(1, totals.expense || 1);
    const hs = dHealthScore({ income: totals.income, expense: totals.expense, liabilities, assets, emergencyMonths, budgetCount: items.length, overBudgetCount: over, emergencyTargetMonths: ledger.setting<number>('emergency_months') ?? 3 }) as any;
    return { ...hs, totals, period, liquid, liabilities };
  });
}

export function lastAccountId(memberId?: string): string | null {
  void memberId;
  const id = ledger.setting<string | null>('last_account_id', true);
  if (id && ledger.get('accounts', id) && !ledger.get('accounts', id)!.archived) return id;
  const first = ledger.accounts.find((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind) && a.kind === 'cash') ??
    ledger.accounts.find((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind));
  return first?.id ?? null;
}