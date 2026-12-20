import { describe, expect, it } from 'vitest';
import { currencySymbol, formatCurrencyOption } from '$lib/i18n/currency';

describe('currency option formatter', () => {
  it('shows code and Indonesian name for curated codes (2026-12-12)', () => {
    expect(formatCurrencyOption('IDR')).toBe('IDR-Rupiah Indonesia');
    expect(formatCurrencyOption('USD')).toBe('USD-Dolar Amerika Serikat');
    expect(formatCurrencyOption('MYR')).toBe('MYR-Ringgit Malaysia');
    expect(formatCurrencyOption('SGD')).toBe('SGD-Dolar Singapura');
    expect(formatCurrencyOption('GBP')).toBe('GBP-Pound Inggris');
    expect(formatCurrencyOption('KRW')).toBe('KRW-Won Korea Selatan');
    expect(formatCurrencyOption('CHF')).toBe('CHF-Franc Swiss');
    expect(currencySymbol('USD')).toBe('$');
    expect(currencySymbol('MYR')).toBe('RM');
  });
  it('falls back to the code when the currency is unknown', () => {
    expect(formatCurrencyOption('XXX')).toBe('XXX-XXX');
    expect(currencySymbol('XXX')).toBe('XXX');
  });
});
