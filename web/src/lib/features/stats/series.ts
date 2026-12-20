// Pure series builders shared by Statistik, Beranda and Anggaran (unit-tested in tests/unit/features.charts.test.ts).
import { addDays, lastDayOfMonth, prevMonth } from '$domain/date.js';

export interface TxLite { date: string; kind: string; base_amount: number; category_id?: string | null; account_id?: string; member_id?: string }

/** Expense per day-of-month, index 0 = day 1. */
export function dailyExpense(txs: TxLite[], month: string): number[] {
  const n = lastDayOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
  const out = new Array<number>(n).fill(0);
  for (const t of txs) {
    if (t.kind !== 'expense' || t.date.slice(0, 7) !== month) continue;
    out[Number(t.date.slice(8, 10)) - 1] += t.base_amount;
  }
  return out;
}

/** Income per day-of-month, index 0 = day 1. */
export function dailyIncome(txs: TxLite[], month: string): number[] {
  const n = lastDayOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
  const out = new Array<number>(n).fill(0);
  for (const t of txs) {
    if (t.kind !== 'income' || t.date.slice(0, 7) !== month) continue;
    out[Number(t.date.slice(8, 10)) - 1] += t.base_amount;
  }
  return out;
}

/**
 * Net cashflow per day-of-month: income minus expense (index 0 = day 1).
 * Transfers move money between own accounts and balance adjustments correct a balance, so neither is cashflow.
 */
export function dailyNet(txs: TxLite[], month: string): number[] {
  const inc = dailyIncome(txs, month);
  const exp = dailyExpense(txs, month);
  return inc.map((v, i) => v - exp[i]);
}

/** Cumulative series limited to the first `upto` days (null afterwards so the line stops at "today"). */
export function cumulativeUpTo(daily: number[], upto: number): (number | null)[] {
  let s = 0;
  return daily.map((v, i) => (i < upto ? (s += v) : null));
}

/** Inclusive list of YYYY-MM-DD dates from start to end (bounded to 400 entries). */
export function datesInRange(start: string, end: string): string[] {
  const out: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end) return out;
  let d = start;
  while (d <= end && out.length < 400) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

/** The N months ending at `month` (inclusive), oldest first. */
export function monthsEndingAt(month: string, n: number): string[] {
  const out: string[] = [];
  let m = month;
  for (let i = 0; i < n; i++) {
    out.unshift(m);
    m = prevMonth(m);
  }
  return out;
}

/** Percent difference `now` vs `before`, or null when there is no base to compare with. */
export function percentDiff(now: number, before: number): number | null {
  if (!(before > 0)) return null;
  return Math.round(((now - before) / before) * 100);
}

export function average(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

/** Sum of expense per level-1 category id (children rolled into their parent) for one month. */
export function expenseByTopCategory(txs: TxLite[], parentOf: (id: string) => string | null | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txs) {
    if (t.kind !== 'expense' || !t.category_id) continue;
    const top = parentOf(t.category_id) ?? t.category_id;
    m.set(top, (m.get(top) ?? 0) + t.base_amount);
  }
  return m;
}