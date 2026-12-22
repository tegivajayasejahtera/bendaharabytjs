// Display helpers for recurring rules (pure; unit-tested).
import { occurrences } from '$domain/recurrence.js';
import { addDays, lastDayOfMonth } from '$domain/date.js';
import { MONTHS, WEEKDAYS } from '$lib/i18n/format';
import { t } from '$lib/i18n/lang.svelte';

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export interface RuleLike {
  id: string; freq: string; interval: number; day_of_month: number | null; weekday: number | null; month_of_year: number | null;
  start_date: string; end_date: string | null; skipped_dates: string[]; active: number; deleted_at?: string | null;
}
export interface TxLink { recurring_id: string | null; occurrence_date: string | null }

export function describeRule(r: RuleLike): string {
  const n = r.interval || 1;
  const endMonth = r.day_of_month === 31;
  const monthId = MONTHS[(r.month_of_year ?? 1) - 1];
  const monthEn = MONTHS_EN[(r.month_of_year ?? 1) - 1];
  const idDay = endMonth ? 'akhir bulan' : 'tanggal ' + r.day_of_month;
  const enDay = endMonth ? 'last day of the month' : 'day ' + r.day_of_month;
  const idYearDay = endMonth ? 'akhir ' + monthId : r.day_of_month + ' ' + monthId;
  const enYear = endMonth ? 'end of ' + monthEn : 'day ' + r.day_of_month + ' of ' + monthEn;
  const weekdayId = WEEKDAYS[(r.weekday ?? 1) - 1];
  const weekdayEn = WEEKDAYS_EN[(r.weekday ?? 1) - 1];
  switch (r.freq) {
    case 'daily':
      return t(n === 1 ? 'Tiap hari' : 'Tiap ' + n + ' hari', n === 1 ? 'Every day' : 'Every ' + n + ' days');
    case 'weekly':
      return t((n === 1 ? 'Tiap ' : 'Tiap ' + n + ' minggu, ') + weekdayId, (n === 1 ? 'Every ' : 'Every ' + n + ' weeks, ') + weekdayEn);
    case 'monthly':
      return t((n === 1 ? 'Tiap bulan ' : 'Tiap ' + n + ' bulan ') + idDay, (n === 1 ? 'Every month on ' : 'Every ' + n + ' months on ') + enDay);
    default:
      return t((n === 1 ? 'Tiap tahun ' : 'Tiap ' + n + ' tahun ') + idYearDay, (n === 1 ? 'Every year on ' : 'Every ' + n + ' years on ') + enYear);
  }
}

const isDone = (r: RuleLike, d: string, txs: TxLink[]) => (r.skipped_dates ?? []).includes(d) || txs.some((t) => t.recurring_id === r.id && t.occurrence_date === d);

/** First upcoming occurrence (today or later) that is not yet paid or skipped. */
export function nextOccurrence(r: RuleLike, today: string, txs: TxLink[]): string | null {
  const list = occurrences(r, today, addDays(today, 800)) as string[];
  return list.find((d) => !isDone(r, d, txs)) ?? null;
}

/** Status of this month's occurrences: telat when an unpaid one is already past (within 60 days). */
export function periodStatus(r: RuleLike, today: string, txs: TxLink[]): 'lunas' | 'belum' | 'telat' | null {
  if (!r.active) return null;
  const late = (occurrences(r, addDays(today, -60), addDays(today, -1)) as string[]).some((d) => !isDone(r, d, txs));
  if (late) return 'telat';
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const from = today.slice(0, 8) + '01';
  const to = today.slice(0, 8) + String(lastDayOfMonth(y, m)).padStart(2, '0');
  const occ = occurrences(r, from, to) as string[];
  if (!occ.length) return null;
  return occ.every((d) => isDone(r, d, txs)) ? 'lunas' : 'belum';
}
