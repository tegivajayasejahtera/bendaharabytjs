/**
 * Hand-written declarations for server/src/domain/budget.js (feedback 10, 2026-12-12).
 * A level-1 row is the roll-up of the category's own cap plus the caps set on its
 * subcategories; an optional nested child row caps one subcategory. Child rows are never
 * added to the totals (no double counting).
 */
export interface BudgetChildStatus {
  category_id: string;
  effective: number;
  spent: number;
  remaining: number;
  pct: number;
  status: 'ok' | 'warn' | 'over';
}

export interface BudgetItemStatus {
  category_id: string;
  /** Combined cap: the category's own cap plus every subcategory cap (null when nothing is capped). */
  effective: number | null;
  /** Cap set on the category itself, without its subcategories (null when the category has no cap). */
  own_effective: number | null;
  /** Sum of the caps set on this category's subcategories. */
  children_effective: number;
  /** Carry-over from the category's own template (never from a subcategory cap). */
  carry: number;
  available: number | null;
  spent: number;
  remaining: number | null;
  pct: number;
  status: 'ok' | 'warn' | 'over' | 'none';
  /** Level-2 subcategories of this category that have their own cap. */
  children: BudgetChildStatus[];
}

export function budgetMonth(
  ctx: { budgets: any[]; categories: any[]; txs: any[] },
  month: string,
  alertPct?: number
): { items: BudgetItemStatus[]; totals: { available: number; spent: number; remaining: number } };
