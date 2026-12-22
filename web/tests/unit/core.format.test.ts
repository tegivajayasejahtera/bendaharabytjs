import { describe, expect, it } from 'vitest';
import { formatMoney, formatCompact, formatDate, formatMonth, formatDateRel, dueLabel, formatShort } from '$lib/i18n/format';

describe('format id-ID', () => {
  it('formats rupiah', () => {
    expect(formatMoney(32000, 'IDR')).toBe('Rp 32.000');
    expect(formatMoney(-32000, 'IDR')).toBe('\u2212Rp 32.000');
    expect(formatMoney(15000000, 'IDR', { sign: true })).toBe('+Rp 15.000.000');
    expect(formatMoney(0, 'IDR', { sign: true })).toBe('Rp 0');
  });
  it('formats foreign currencies with exponent', () => {
    expect(formatMoney(1999, 'USD')).toBe('US$ 19,99');
    expect(formatMoney(1500, 'JPY')).toBe('\u00a5 1.500');
    expect(formatMoney(12345, 'KWD')).toBe('KWD 12,345');
  });
  it('formats compact amounts', () => {
    expect(formatCompact(4213500)).toBe('Rp 4,2 jt');
    expect(formatCompact(1500)).toBe('Rp 1,5 rb');
    expect(formatCompact(2000000)).toBe('Rp 2 jt');
    expect(formatCompact(3200000000)).toBe('Rp 3,2 M');
    expect(formatCompact(950)).toBe('Rp 950');
    expect(formatCompact(-18400000)).toBe('\u2212Rp 18,4 jt');
    expect(formatShort(125000)).toBe('125rb');
  });
  it('formats dates and months', () => {
    expect(formatDate('2026-12-10')).toBe('10 Des 2026');
    expect(formatDate('2026-12-10', { weekday: true })).toBe('Kam, 10 Des 2026');
    expect(formatMonth('2026-12')).toBe('Desember 2026');
    expect(formatMonth('2026-12', { short: true })).toBe('Des 2026');
  });
  it('relative dates', () => {
    expect(formatDateRel('2026-12-10', '2026-12-10')).toBe('Hari ini');
    expect(formatDateRel('2026-12-09', '2026-12-10')).toBe('Kemarin');
    expect(formatDateRel('2026-12-01', '2026-12-10')).toBe('1 Des');
    expect(dueLabel('2026-12-15', '2026-12-10')).toBe('dalam 5 hari');
    expect(dueLabel('2026-12-08', '2026-12-10')).toBe('Terlambat 2 hari');
  });
});
