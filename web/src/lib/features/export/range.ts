// Export period -> query string (pure; unit-tested).
import { lastDayOfMonth } from '$domain/date.js';

export type ExportPeriod = 'month' | 'year' | 'all' | 'range';

export function exportRange(p: ExportPeriod, today: string, from = '', to = ''): { from: string | null; to: string | null } {
  if (p === 'month') {
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7));
    return { from: today.slice(0, 8) + '01', to: today.slice(0, 8) + String(lastDayOfMonth(y, m)).padStart(2, '0') };
  }
  if (p === 'year') return { from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
  if (p === 'range') return { from: from || null, to: to || null };
  return { from: null, to: null };
}

export function exportUrl(fmt: 'csv' | 'xlsx', r: { from: string | null; to: string | null }): string {
  const q = new URLSearchParams();
  if (r.from) q.set('from', r.from);
  if (r.to) q.set('to', r.to);
  const s = q.toString();
  return '/api/export.' + fmt + (s ? '?' + s : '');
}
