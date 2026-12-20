// Parsing/formatting of typed money in forms (id-ID: dot thousands, comma decimals; leading minus allowed).
import { exponent } from '$domain/currency.js';
import { parseAmount } from '$lib/i18n/keypad';

/** Typed text -> minor units, or null when empty/invalid. */
export function parseMinorText(text: string, currency = 'IDR'): number | null {
  const t = text.trim();
  if (!t) return null;
  const neg = t.startsWith('-') || t.startsWith('\u2212');
  const body = neg ? t.slice(1) : t;
  const v = parseAmount(body, exponent(currency));
  if (v === null) return null;
  return neg ? -v : v;
}

/** Minor units -> editable text (12000, 19,99). */
export function minorToText(minor: number, currency = 'IDR'): string {
  const e = exponent(currency);
  const neg = minor < 0;
  const s = String(Math.abs(Math.round(minor))).padStart(e + 1, '0');
  const int = e ? s.slice(0, -e) : s;
  const frac = e ? s.slice(-e).replace(/0+$/, '') : '';
  return (neg ? '-' : '') + int + (frac ? ',' + frac : '');
}

const MAX_DIGITS = 15;

/** Group the integer part with id-ID dots: 12000 -> 12.000, 16250,5 -> 16.250,5. */
export function groupDigits(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Live grouping for a money field as the user types (SPEC section 10.7).
 * Returns the grouped text plus the caret position that keeps the same number of digits to its left,
 * so typing in the middle of a number does not jump the cursor. Dots group thousands, comma is the
 * decimal mark.
 */
export function groupMoneyText(raw: string, caret: number, exponent = 0): { text: string; caret: number } {
  const before = raw.slice(0, Math.max(0, Math.min(caret, raw.length)));
  const digitsBefore = (before.match(/\d/g) ?? []).length;
  let cleaned = raw.replace(exponent > 0 ? /[^\d,]/g : /[^\d]/g, '');
  if (exponent > 0) {
    const i = cleaned.indexOf(',');
    if (i >= 0) cleaned = cleaned.slice(0, i + 1) + cleaned.slice(i + 1).replace(/,/g, '');
  }
  const comma = exponent > 0 && cleaned.includes(',');
  const [intRaw = '', fracRaw = ''] = comma ? cleaned.split(',') : [cleaned, ''];
  const int = intRaw.replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITS);
  const frac = comma ? fracRaw.slice(0, exponent) : '';
  const text = groupDigits(int) + (comma ? ',' + frac : '');
  let pos = text.length;
  if (digitsBefore === 0) pos = 0;
  else {
    let seen = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] >= '0' && text[i] <= '9') {
        seen += 1;
        if (seen === digitsBefore) { pos = i + 1; break; }
      }
    }
  }
  // Keep the caret after a separator when it sat on the group boundary.
  if (text[pos] === '.') pos += 1;
  return { text, caret: pos };
}
