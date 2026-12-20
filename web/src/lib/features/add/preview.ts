// View-layer helpers for the add sheet. They are pure so vitest can cover them without a DOM
// (the unit suite runs in the node environment, §9).

/** CategoryGrid is always one row: three tiles + "Semua" (2026-12-12). */
export const TILE_LIMIT = 3;

/** Always keep the grid to three recommended tiles, so four columns never wrap onto a second row. */
export function limitTiles<T>(tiles: T[]): T[] {
  return tiles.slice(0, TILE_LIMIT);
}

/**
 * The three tile ids to show: the most-used ones, with the current pick swapped into the last
 * slot when it is not already among them (so a picked category never disappears on save/edit).
 */
export function tileIds(ids: string[], selected: string, n = TILE_LIMIT): string[] {
  const head = ids.slice(0, n);
  if (!selected || head.includes(selected)) return head;
  return [...head.slice(0, Math.max(0, n - 1)), selected];
}

/** The three transaction kinds the add sheet can record. */
export type AddKind = 'expense' | 'income' | 'transfer';

/**
 * Whether an account kind may be used for a transaction kind. A credit card can be charged
 * (expense) and paid off (transfer destination), but never receive money, so Pemasukan leaves
 * cards out of its account picker (2026-12-12).
 */
export function accountFitsKind(kind: AddKind, accountKind: string): boolean {
  if (kind === 'transfer') return true;
  if (accountKind === 'cash' || accountKind === 'bank' || accountKind === 'ewallet') return true;
  return kind === 'expense' && accountKind === 'credit_card';
}

/**
 * The quiet "≈ Rp ..." line under the amount: only while the typed currency differs from the
 * account currency and the converted amount is a positive minor-unit number. Returns the account
 * currency amount to render, or null to hide the line.
 */
export function conversionPreview(
  typedMinor: number | null,
  accMinor: number | null,
  typedCur: string,
  accCur: string,
): number | null {
  if (!typedCur || !accCur || typedCur === accCur) return null;
  if (typedMinor === null || typedMinor <= 0) return null;
  if (accMinor === null || accMinor <= 0) return null;
  return accMinor;
}

/** How long the save button keeps its success state before the sheet closes (ms). */
export function savedHoldMs(reduced: boolean): number {
  return reduced ? 200 : 520;
}
