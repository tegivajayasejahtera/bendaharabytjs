// id-ID formatting (SPEC §7.6). Built on $domain currency exponents; never uses Intl currencyDisplay.
import { exponent } from '$domain/currency.js';
import { currentLang } from './lang.svelte';

export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export const WEEKDAYS_SHORT = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']; // ISO order, Monday first
export const WEEKDAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS_SHORT_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // ISO order, Monday first
const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Localized month names (January-first). Defaults to Indonesian. */
export function monthNames(short = false): string[] {
  const en = currentLang() === 'en';
  if (short) return en ? MONTHS_SHORT_EN : MONTHS_SHORT;
  return en ? MONTHS_EN : MONTHS;
}

/** Localized weekday names (Monday-first, index 0 = Monday). Defaults to Indonesian. */
export function weekdayNames(short = false): string[] {
  const en = currentLang() === 'en';
  if (short) return en ? WEEKDAYS_SHORT_EN : WEEKDAYS_SHORT;
  return en ? WEEKDAYS_EN : WEEKDAYS;
}

/** Short localized month name from a 1-based month number (1 = January). */
export function monthShort(m: number): string {
  return monthNames(true)[m - 1] ?? '';
}

/** Full localized month name from a 1-based month number (1 = January). */
export function monthFullName(m: number): string {
  return monthNames(false)[m - 1] ?? '';
}

/** Short localized weekday name from a Monday-first index (0 = Monday). */
export function weekdayShort(index: number): string {
  return weekdayNames(true)[index] ?? '';
}

/** Full localized weekday name from a Monday-first index (0 = Monday). */
export function weekdayFullName(index: number): string {
  return weekdayNames(false)[index] ?? '';
}

const MINUS = '\u2212';

const SYMBOLS: Record<string, string> = {
  IDR: 'Rp', USD: 'US$', EUR: '\u20ac', SGD: 'S$', AUD: 'A$', JPY: '\u00a5', GBP: '\u00a3', MYR: 'RM', CNY: 'CN\u00a5', THB: '\u0e3f', KRW: '\u20a9', INR: '\u20b9'
};

export function symbolOf(code: string): string {
  return SYMBOLS[code] ?? code;
}

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Plain number in id-ID style from minor units: 1999,USD -> "19,99"; 32000,IDR -> "32.000". */
export function formatNumber(minor: number, code = 'IDR'): string {
  const e = exponent(code);
  const abs = Math.abs(Math.round(minor));
  const s = String(abs).padStart(e + 1, '0');
  const int = e ? s.slice(0, -e) : s;
  const frac = e ? s.slice(-e) : '';
  return group(int) + (frac ? ',' + frac : '');
}

export interface MoneyOpts {
  sign?: boolean;
  compact?: boolean;
}

export function formatMoney(amount: number, code = 'IDR', opts: MoneyOpts = {}): string {
  const neg = amount < 0;
  const sign = neg ? MINUS : opts.sign && amount > 0 ? '+' : '';
  if (opts.compact && code === 'IDR') return sign + formatCompact(Math.abs(amount));
  return sign + symbolOf(code) + ' ' + formatNumber(amount, code);
}

function dec1(n: number): string {
  const r = Math.round(n * 10) / 10;
  const s = String(r).replace('.', ',');
  return s.endsWith(',0') ? s.slice(0, -2) : s;
}

/** formatCompact(4213500) -> "Rp 4,2 jt". Works on whole rupiah (base amounts). */
export function formatCompact(idr: number): string {
  const neg = idr < 0;
  const v = Math.abs(idr);
  let body: string;
  if (v >= 1e9) body = dec1(v / 1e9) + ' M';
  else if (v >= 1e6) body = dec1(v / 1e6) + ' jt';
  else if (v >= 1e3) body = dec1(v / 1e3) + ' rb';
  else body = String(Math.round(v));
  return (neg ? MINUS : '') + 'Rp ' + body;
}

export interface DateOpts {
  weekday?: boolean;
  short?: boolean; // omit year
}

function parts(d: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (!m) return [1970, 1, 1];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** ISO weekday 1..7 for a YYYY-MM-DD date (calendar arithmetic, timezone-free). */
export function weekdayOf(d: string): number {
  const [y, m, day] = parts(d);
  const w = new Date(Date.UTC(y, m - 1, day)).getUTCDay();
  return w === 0 ? 7 : w;
}

export function formatDate(d: string, opts: DateOpts = {}): string {
  const [y, m, day] = parts(d);
  let s = day + ' ' + monthShort(m) + (opts.short ? '' : ' ' + y);
  if (opts.weekday) s = weekdayShort(weekdayOf(d) - 1) + ', ' + s;
  return s;
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/** "Hari ini" / "Kemarin" / "10 Des" (English in en mode). */
export function formatDateRel(d: string, today: string, opts: DateOpts = {}): string {
  const diff = daysBetween(d, today);
  if (diff === 0) return currentLang() === 'en' ? 'Today' : 'Hari ini';
  if (diff === 1) return currentLang() === 'en' ? 'Yesterday' : 'Kemarin';
  return formatDate(d, { short: parts(d)[0] === parts(today)[0], ...opts });
}

export function formatMonth(m: string, opts: { short?: boolean } = {}): string {
  const [y, mo] = m.split('-').map(Number);
  return monthNames(!!opts.short)[mo - 1] + ' ' + y;
}

export function monthName(m: string): string {
  return monthNames(false)[Number(m.split('-')[1]) - 1];
}

/** "dalam 3 hari" / "Hari ini" / "Telat 2 hari" relative to today. */
export function dueLabel(date: string, today: string): string {
  const diff = daysBetween(today, date);
  const en = currentLang() === 'en';
  if (diff < 0) {
    const n = -diff;
    return en ? 'Overdue by ' + n + (n === 1 ? ' day' : ' days') : 'Terlambat ' + n + ' hari';
  }
  if (diff === 0) return en ? 'Today' : 'Hari ini';
  if (diff === 1) return en ? 'Tomorrow' : 'Besok';
  return en ? 'in ' + diff + (diff === 1 ? ' day' : ' days') : 'dalam ' + diff + ' hari';
}

export function relativeTime(iso: string | null, now = Date.now()): string {
  const en = currentLang() === 'en';
  if (!iso) return en ? 'never' : 'belum pernah';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return en ? 'just now' : 'baru saja';
  const min = Math.round(s / 60);
  if (min < 60) return en ? min + (min === 1 ? ' minute ago' : ' minutes ago') : min + ' menit lalu';
  const h = Math.round(min / 60);
  if (h < 24) return en ? h + (h === 1 ? ' hour ago' : ' hours ago') : h + ' jam lalu';
  const d = Math.round(h / 24);
  return en ? d + (d === 1 ? ' day ago' : ' days ago') : d + ' hari lalu';
}

export function formatBytes(n: number): string {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return dec1(n / 1024) + ' KB';
  return dec1(n / 1024 / 1024) + ' MB';
}

export function plural(n: number, one: string): string {
  return n + ' ' + one;
}

/** Digit-only normalisation used by search ("32rb" etc. lives in features/search). */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
/** Short amount for calendar cells: 125rb, 1,2jt (no currency symbol). */
export function formatShort(n: number): string {
  const v = Math.abs(n);
  if (v >= 1e9) return dec1(v / 1e9) + 'M';
  if (v >= 1e6) return dec1(v / 1e6) + 'jt';
  if (v >= 1e3) return Math.round(v / 1e3) + 'rb';
  return String(Math.round(v));
}
