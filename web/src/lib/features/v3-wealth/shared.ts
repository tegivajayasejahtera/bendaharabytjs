// Shared labels, number helpers and share-target text parsing for v3 wealth pages.
import { baseCur, money, compactMoney, parseMoneyField, moneyField, errorText, initialsOf, formatDateTimeShort, kindLabel, roleLabel, MODE_LABEL, ACCOUNT_KIND_LABEL, ROLE_LABEL, isOwnerNow } from '$lib/features/v3-modes/shared';
import { session } from '$lib/stores/session.svelte';
import { symbolOf } from '$lib/i18n/format';
import { t } from '$lib/i18n/lang.svelte';

export {
  baseCur, money, compactMoney, parseMoneyField, moneyField, errorText, initialsOf,
  formatDateTimeShort, kindLabel, roleLabel, MODE_LABEL, ACCOUNT_KIND_LABEL, ROLE_LABEL, isOwnerNow
};

export const ASSET_CATEGORIES: Record<string, string> = {
  properti: 'Properti',
  kendaraan: 'Kendaraan',
  perhiasan: 'Perhiasan',
  elektronik: 'Elektronik',
  lainnya: 'Lainnya'
};

export const DEP_METHOD_LABEL: Record<string, string> = {
  none: 'Tidak menyusut',
  straight_line: 'Garis lurus',
  declining: 'Saldo menurun'
};

export const INV_TYPE_LABEL: Record<string, string> = {
  stock: 'Saham',
  mutual_fund: 'Reksa Dana',
  etf: 'ETF',
  bond: 'Obligasi',
  crypto: 'Kripto',
  gold: 'Emas',
  silver: 'Perak'
};

export const INV_TYPE_ORDER = ['stock', 'mutual_fund', 'etf', 'bond', 'crypto', 'gold', 'silver'] as const;

export const PRICE_SOURCE_LABEL: Record<string, string> = {
  manual: 'Manual',
  yahoo: 'Yahoo Finance',
  coingecko: 'CoinGecko',
  goldapi: 'Gold API'
};

const ASSET_CATEGORY_LABEL_EN: Record<string, string> = {
  Properti: 'Property', Kendaraan: 'Vehicle', Perhiasan: 'Jewelry', Elektronik: 'Electronics', Lainnya: 'Other'
};
export function assetCategoryLabel(key: string): string {
  const id = ASSET_CATEGORIES[key] ?? key;
  return t(id, ASSET_CATEGORY_LABEL_EN[id] ?? id);
}

const DEP_METHOD_LABEL_EN: Record<string, string> = {
  'Tidak menyusut': 'No depreciation', 'Garis lurus': 'Straight line', 'Saldo menurun': 'Declining balance'
};
export function depMethodLabel(key: string): string {
  const id = DEP_METHOD_LABEL[key] ?? key;
  return t(id, DEP_METHOD_LABEL_EN[id] ?? id);
}

const INV_TYPE_LABEL_EN: Record<string, string> = {
  Saham: 'Stocks', 'Reksa Dana': 'Mutual fund', ETF: 'ETF', Obligasi: 'Bonds', Kripto: 'Crypto', Emas: 'Gold', Perak: 'Silver'
};
export function invTypeLabel(key: string): string {
  const id = INV_TYPE_LABEL[key] ?? key;
  return t(id, INV_TYPE_LABEL_EN[id] ?? id);
}

const PRICE_SOURCE_LABEL_EN: Record<string, string> = { Manual: 'Manual', 'Yahoo Finance': 'Yahoo Finance', CoinGecko: 'CoinGecko', 'Gold API': 'Gold API' };
export function priceSourceLabel(key: string): string {
  const id = PRICE_SOURCE_LABEL[key] ?? key;
  return t(id, PRICE_SOURCE_LABEL_EN[id] ?? id);
}

const UNIT_LABEL_EN: Record<string, string> = { lembar: 'shares', gram: 'grams', koin: 'coins', unit: 'units' };
export function unitLabel(unit: string): string {
  return t(unit, UNIT_LABEL_EN[unit] ?? unit);
}

const WEEKDAY_LABEL_EN: Record<string, string> = {
  Senin: 'Monday', Selasa: 'Tuesday', Rabu: 'Wednesday', Kamis: 'Thursday', Jumat: 'Friday', Sabtu: 'Saturday', Minggu: 'Sunday'
};
export function weekdayLabel(value: string): string {
  const id = WEEKDAY_OPTIONS.find((x) => x.value === String(value))?.label ?? value;
  return t(id, WEEKDAY_LABEL_EN[id] ?? id);
}

export const UNIT_OPTIONS = ['lembar', 'gram', 'koin', 'unit'];

export const DEFAULT_UNIT_BY_TYPE: Record<string, string> = {
  stock: 'lembar',
  mutual_fund: 'unit',
  etf: 'lembar',
  bond: 'lembar',
  crypto: 'koin',
  gold: 'gram',
  silver: 'gram'
};

export const DEFAULT_SOURCE_BY_TYPE: Record<string, string> = {
  stock: 'yahoo',
  mutual_fund: 'yahoo',
  etf: 'yahoo',
  bond: 'manual',
  crypto: 'coingecko',
  gold: 'goldapi',
  silver: 'goldapi'
};

export const WEEKDAY_OPTIONS = [
  { value: '1', label: 'Senin' },
  { value: '2', label: 'Selasa' },
  { value: '3', label: 'Rabu' },
  { value: '4', label: 'Kamis' },
  { value: '5', label: 'Jumat' },
  { value: '6', label: 'Sabtu' },
  { value: '7', label: 'Minggu' }
];

export const BADGE_ICONS: Record<string, string> = {
  first_tx: 'receipt',
  tx_100: 'checklist',
  first_budget: 'percent',
  goal_reached: 'target',
  first_investment: 'trending-up',
  streak_7: 'calendar',
  streak_30: 'sparkles',
  couple_space: 'users',
  business_space: 'briefcase',
  pin_set: 'lock'
};

/** Parse a decimal typed in an input (dot or comma decimal). */
export function parseDecimal(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const raw = String(text ?? '').trim().replace(/\s+/g, '');
  if (!raw) return null;
  let s = raw;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Quantity with up to 8 decimals, id-ID separators. */
export function formatQty(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('id-ID', { maximumFractionDigits: 8 });
}

/** Price per unit in base currency without rounding to whole rupiah. */
export function priceText(n: number, currency = baseCur()): string {
  if (!Number.isFinite(n)) return symbolOf(currency) + ' 0';
  if (currency === 'IDR') return symbolOf(currency) + ' ' + n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
  return money(Math.round(n), currency);
}

export function formatPercent(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '0%';
  return n.toLocaleString('id-ID', { maximumFractionDigits: digits }) + '%';
}

/** Whether the signed-in member may write ledger settings for this space. */
export function canEditLedgerSettings(): boolean {
  if (session.publicRole === 'viewer') return false;
  if (session.mode === 'business') {
    return session.publicRole === 'owner' || session.currentSpace?.is_owner === true || session.currentSpace?.role === 'owner';
  }
  return true;
}

export function formatBytesShort(n: number): string {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' KB';
  return (n / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' MB';
}

// ------------------------------------------------------------ share text parsing

function parseNumberToken(raw: string): number | null {
  let s = raw.trim().replace(/\s+/g, '');
  if (!s) return null;
  // Strip trailing separators/punctuation that are not part of the number.
  s = s.replace(/[.,]+$/, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) {
    // id-ID: dots group thousands, comma is decimal (e.g. 1.250.000,50).
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length > 2) s = parts.join('');
    else if (parts[1].length === 3) s = parts.join('');
    // otherwise keep as decimal
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length > 2) s = parts.join('');
    else if (parts[1].length === 3) s = parts.join('');
    else s = parts.join('.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function suffixMultiplier(suffix: string | undefined): number {
  if (!suffix) return 1;
  const s = suffix.toLowerCase();
  if (s === 'rb' || s === 'ribu' || s === 'k') return 1000;
  if (s === 'jt' || s === 'juta') return 1000000;
  return 1;
}

export interface ParsedShare {
  amount: number | null;
  description: string;
}

/**
 * Parse a rupiah amount and the remaining description from OS-shared text.
 * Supports Rp/IDR prefixes, 25.000, 25rb/25k, 1,5jt.
 */
export function parseShareText(input: string): ParsedShare {
  const source = String(input ?? '').replace(/\r/g, '').replace(/\s+/g, ' ').trim();
  if (!source) return { amount: null, description: '' };

  const patterns: { re: RegExp; pick: (m: RegExpMatchArray) => { num: string; mult: number } | null }[] = [
    {
      re: /(?:\brp\.?\s*|\bidr\s*)(\d[\d.,]*)(?:\s*(rb|ribu|k|jt|juta)\b)?/gi,
      pick: (m) => ({ num: m[1], mult: suffixMultiplier(m[2]) })
    },
    {
      re: /(?<![\d./-])(\d[\d.,]*?)\s*(rb|ribu|k|jt|juta)\b/gi,
      pick: (m) => ({ num: m[1], mult: suffixMultiplier(m[2]) })
    },
    {
      re: /(?<![\d./-])(\d{1,3}(?:[.,]\d{3})+|\d{3,})(?![\d./-])/g,
      pick: (m) => ({ num: m[1], mult: 1 })
    }
  ];

  for (const p of patterns) {
    const m = p.re.exec(source);
    if (!m) continue;
    const picked = p.pick(m);
    if (!picked) continue;
    const base = parseNumberToken(picked.num);
    if (base === null) continue;
    const amount = Math.round(base * picked.mult);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const rest = (source.slice(0, m.index) + ' ' + source.slice(m.index + m[0].length))
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-–—:;,]+/, '')
      .replace(/[\s\-–—:;,]+$/, '')
      .trim();
    return { amount, description: rest.slice(0, 500) };
  }
  return { amount: null, description: source.slice(0, 500) };
}
