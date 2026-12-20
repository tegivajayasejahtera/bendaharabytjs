// Currency symbol + option-label helpers for pickers (feedback C5). Kept separate
// from i18n/format (which renders money amounts) because pickers need short, stable
// symbols ("$", "RM") and Indonesian display names.
import { CURRENCIES } from '$domain/currency.js';

export const CURRENCY_SYMBOLS: Record<string, string> = {
  IDR: 'Rp', USD: '$', EUR: '\u20ac', SGD: 'S$', MYR: 'RM', AUD: 'A$', GBP: '\u00a3', JPY: '\u00a5', CNY: 'CN\u00a5', SAR: 'SR', AED: 'AED', THB: '\u0e3f'
};

export const CURRENCY_SHORT_NAMES: Record<string, string> = {
  IDR: 'Rupiah', USD: 'Dolar Amerika', EUR: 'Euro', SGD: 'Dolar Singapura', MYR: 'Ringgit',
  AUD: 'Dolar Australia', GBP: 'Pound Inggris', JPY: 'Yen Jepang', CNY: 'Yuan Tiongkok',
  SAR: 'Riyal Saudi', AED: 'Dirham UEA', THB: 'Baht Thailand'
};

/** Symbol for a currency code, falling back to the code itself. */
export function currencySymbol(code: string): string {
  return CURRENCY_SYMBOLS[code] ?? code;
}

/**
 * "IDR-Rupiah Indonesia" — code plus the full Indonesian name for a <select> option (2026-12-12:
 * the symbol and short-name parts made the list hard to scan; accounts use the same format).
 */
export function formatCurrencyOption(code: string): string {
  const name = CURRENCIES.find((c) => c.code === code)?.name ?? code;
  return `${code}-${name}`;
}
