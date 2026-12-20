import { describe, expect, it } from 'vitest';
import { press, parseAmount, displayExpression, evaluate, keyFromEvent } from '$lib/i18n/keypad';

const type = (keys: string[], exp = 0) => keys.reduce((e, k) => press(e, k, exp), '');

describe('keypad', () => {
  it('builds numbers and applies 000', () => {
    expect(type(['1', '2', '000'])).toBe('12000');
    expect(type(['000'])).toBe('');
    expect(type(['0', '000'])).toBe('0');
  });
  it('quick math with precedence', () => {
    expect(parseAmount('12000+5000')).toBe(17000);
    expect(parseAmount('1.000*3-500')).toBe(2500);
    expect(parseAmount('2+3*4')).toBe(14);
    expect(parseAmount('12.000+5.000')).toBe(17000);
  });
  it('division by zero and garbage are invalid', () => {
    expect(parseAmount('5/0')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('+')).toBeNull();
  });
  it('replaces trailing operator and ignores a leading one', () => {
    expect(type(['+', '5'])).toBe('5');
    expect(type(['5', '+', '-', '3'])).toBe('5-3');
  });
  it('decimals follow the currency exponent', () => {
    expect(type(['1', '9', ',', '9', '9'], 2)).toBe('19,99');
    expect(type(['1', ',', '9', '9', '9'], 2)).toBe('1,99');
    expect(type(['1', ','], 0)).toBe('1');
    expect(parseAmount('19,99', 2)).toBe(1999);
    expect(type(['5', '000'], 2)).toBe('5,');
  });
  it('limits to 15 digits per number', () => {
    expect(type(Array(20).fill('9')).length).toBe(15);
  });
  it('backspace and clear', () => {
    expect(press('123', 'back')).toBe('12');
    expect(press('123+4', 'clear')).toBe('');
  });
  it('display expression groups thousands', () => {
    expect(displayExpression('12000+5000')).toBe('12.000 + 5.000');
    expect(displayExpression('1999,5')).toBe('1.999,5');
  });
  it('evaluates with a dangling operator', () => {
    expect(evaluate('12+')).toBe(12);
  });
  it('maps physical keys', () => {
    expect(keyFromEvent('Backspace')).toBe('back');
    expect(keyFromEvent('x')).toBe('*');
    expect(keyFromEvent('a')).toBeNull();
  });
});
