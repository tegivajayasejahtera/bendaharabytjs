import { describe, expect, it } from 'vitest';
import { groupMoneyText, groupDigits, parseMinorText, minorToText } from '$lib/features/accounts/moneytext';

// Live grouping (feedback 3): a typed amount gets a dot after every three digits.
const group = (raw: string, caret = raw.length, exp = 0) => groupMoneyText(raw, caret, exp);

describe('moneytext grouping', () => {
  it('adds dots once the integer part passes three digits', () => {
    expect(group('123').text).toBe('123');
    expect(group('1234').text).toBe('1.234');
    expect(group('12000').text).toBe('12.000');
    expect(group('1234567').text).toBe('1.234.567');
  });
  it('keeps the caret next to the same digits while typing mid-number', () => {
    expect(group('123456', 3)).toEqual({ text: '123.456', caret: 4 });
    expect(group('12000', 5)).toEqual({ text: '12.000', caret: 6 });
    expect(group('12.000', 3)).toEqual({ text: '12.000', caret: 3 });
  });
  it('handles backspace across a separator', () => {
    expect(group('12.00', 5)).toEqual({ text: '1.200', caret: 5 });
    expect(group('1.000', 1).text).toBe('1.000');
  });
  it('groups decimals for currencies with an exponent', () => {
    expect(group('16250,5', 8, 2)).toEqual({ text: '16.250,5', caret: 8 });
    expect(group('19,999', 6, 2).text).toBe('19,99');
    expect(group('1,5', 3, 2).text).toBe('1,5');
  });
  it('drops leading zeros and stray characters', () => {
    expect(group('00').text).toBe('0');
    expect(group('0012').text).toBe('12');
    expect(group('12abc000').text).toBe('12.000');
    expect(group('1,5', 3, 0).text).toBe('15');
  });
  it('groups the value it is given back (round trip with the parser)', () => {
    expect(groupDigits('1234567')).toBe('1.234.567');
    expect(parseMinorText('12.000', 'IDR')).toBe(12000);
    expect(parseMinorText('1.234.567', 'IDR')).toBe(1234567);
    expect(parseMinorText('16.250,50', 'USD')).toBe(1625050);
    expect(minorToText(12000, 'IDR')).toBe('12000');
  });
  it('stops at 15 digits', () => {
    expect(group('9'.repeat(20)).text.replace(/\./g, '')).toHaveLength(15);
  });
});
