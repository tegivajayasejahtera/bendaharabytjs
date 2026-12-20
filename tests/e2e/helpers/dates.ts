// Small calendar helpers (UTC, YYYY-MM-DD) for deterministic month/cycle assertions.
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => y + '-' + pad(m) + '-' + pad(d);

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function monthKey(date: string): string {
  return date.slice(0, 7);
}

/** Budget cycle containing `today` for a cycle that starts on `startDay` (1–28). */
export function cyclePeriod(today: string, startDay: number): { start: string; end: string; startMonth: string } {
  const [y, m, d] = today.split('-').map(Number);
  let sy = y;
  let sm = m;
  if (d < startDay) {
    sm -= 1;
    if (sm < 1) { sm = 12; sy -= 1; }
  }
  let ey = sy;
  let em = sm + 1;
  if (em > 12) { em = 1; ey += 1; }
  const end = new Date(Date.UTC(ey, em - 1, startDay) - 86400000).toISOString().slice(0, 10);
  return { start: iso(sy, sm, startDay), end, startMonth: iso(sy, sm, 1).slice(0, 7) };
}

const ID_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Short date as rendered by formatDate(date, { short: true }): "25 Nov" (ID) or "Nov 25" (EN). */
export function shortDate(date: string, lang: 'id' | 'en' = 'id', withYear = false): string {
  const [y, m, d] = date.split('-').map(Number);
  const mon = (lang === 'id' ? ID_MONTHS_SHORT : EN_MONTHS_SHORT)[m - 1];
  if (lang === 'id') return d + ' ' + mon + (withYear ? ' ' + y : '');
  return mon + ' ' + d + (withYear ? ', ' + y : '');
}
