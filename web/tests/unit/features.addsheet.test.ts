import { describe, expect, it } from 'vitest';
import { accountFitsKind, conversionPreview, limitTiles, savedHoldMs, tileIds } from '$lib/features/add/preview';

describe('add sheet view helpers', () => {
  it('always keeps the category grid to three tiles + Semua', () => {
    const tiles = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e' }];
    // three tiles + "Semua" = four grid items in one row at every width (2026-12-12)
    expect(limitTiles(tiles).map((t) => t.id)).toEqual(['a', 'b', 'c']);
    // a short list is never padded: "Semua" is always the last tile in the grid
    expect(limitTiles([{ id: 'a' }])).toEqual([{ id: 'a' }]);
    expect(limitTiles([])).toEqual([]);
  });

  it('keeps the current pick visible by replacing the third tile', () => {
    // already in the top three: nothing changes
    expect(tileIds(['a', 'b', 'c', 'd'], 'b')).toEqual(['a', 'b', 'c']);
    // picked from "Semua": it takes the third slot instead of adding a fourth
    expect(tileIds(['a', 'b', 'c', 'd'], 'z')).toEqual(['a', 'b', 'z']);
    // no pick yet -> the top three
    expect(tileIds(['a', 'b', 'c'], '')).toEqual(['a', 'b', 'c']);
    // fewer suggestions than slots: the pick still shows (and is never dropped)
    expect(tileIds(['a'], 'z')).toEqual(['a', 'z']);
    expect(tileIds([], 'z')).toEqual(['z']);
  });

  it('never offers a credit card as the account for income', () => {
    expect(accountFitsKind('income', 'cash')).toBe(true);
    expect(accountFitsKind('income', 'bank')).toBe(true);
    expect(accountFitsKind('income', 'ewallet')).toBe(true);
    expect(accountFitsKind('income', 'credit_card')).toBe(false);
    // cards are still chargeable, and still payable from a transfer
    expect(accountFitsKind('expense', 'credit_card')).toBe(true);
    expect(accountFitsKind('transfer', 'credit_card')).toBe(true);
    expect(accountFitsKind('transfer', 'loan_payable')).toBe(true);
  });

  it('previews the account-currency amount only for a foreign currency with a rate', () => {
    // typed in USD on an IDR account, 100.00 USD -> Rp 1.600.000
    expect(conversionPreview(10000, 160000000, 'USD', 'IDR')).toBe(160000000);
    // same currency: the amount already is the local amount
    expect(conversionPreview(17000, 17000, 'IDR', 'IDR')).toBeNull();
    // no rate yet -> nothing to promise the user
    expect(conversionPreview(10000, null, 'USD', 'IDR')).toBeNull();
    // empty or invalid amount
    expect(conversionPreview(null, 160000000, 'USD', 'IDR')).toBeNull();
    expect(conversionPreview(0, 0, 'USD', 'IDR')).toBeNull();
    expect(conversionPreview(10000, 0, 'USD', 'IDR')).toBeNull();
  });

  it('holds the save tick longer when motion is allowed', () => {
    expect(savedHoldMs(true)).toBeLessThan(savedHoldMs(false));
    expect(savedHoldMs(false)).toBe(520);
    expect(savedHoldMs(true)).toBe(200);
  });
});
