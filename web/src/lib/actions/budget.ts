// Budget writes (SPEC §8.8). Rows use deterministic ids "bud:<category>:<month|*>".
import { repo } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { writable } from '$lib/features/cards/build';

export const budgetId = (categoryId: string, month: string) => 'bud:' + categoryId + ':' + month;

export interface SaveBudgetInput {
  categoryId: string;
  amount: number;
  carryOver: boolean;
  /** When set, writes an override for that month only (SPEC §8.8 "Hanya untuk <bulan>"). */
  onlyMonth?: string | null;
  /** Month shown in the UI when saving; the template starts here when new. */
  viewMonth: string;
}

export async function saveBudget(i: SaveBudgetInput): Promise<void> {
  const ops: { entity: 'budgets'; id: string; data?: Record<string, unknown>; delete?: boolean }[] = [];
  if (i.onlyMonth) {
    const id = budgetId(i.categoryId, i.onlyMonth);
    ops.push({ entity: 'budgets', id, data: { id, category_id: i.categoryId, month: i.onlyMonth, amount: i.amount, carry_over: 0, start_month: null } });
  } else {
    const tid = budgetId(i.categoryId, '*');
    const tpl = ledger.get('budgets', tid);
    const start = tpl?.start_month ?? (i.viewMonth < session.currentMonth ? i.viewMonth : session.currentMonth);
    ops.push({
      entity: 'budgets', id: tid,
      data: { id: tid, category_id: i.categoryId, month: '*', amount: i.amount, carry_over: i.carryOver ? 1 : 0, start_month: start <= i.viewMonth ? start : i.viewMonth }
    });
    // a month override on the viewed month would hide the template change
    const oid = budgetId(i.categoryId, i.viewMonth);
    if (ledger.get('budgets', oid)) ops.push({ entity: 'budgets', id: oid, delete: true });
  }
  await repo.batch(ops);
}

/** Remove the monthly template and every month override of a category (Hapus batas). */
export async function removeBudget(categoryId: string): Promise<void> {
  const rows = ledger.budgets.filter((b) => b.category_id === categoryId);
  if (!rows.length) return;
  await repo.batch(rows.map((b) => ({ entity: 'budgets' as const, id: b.id, delete: true })));
}

/** Remove only the override of one month (falls back to the template). */
export async function removeBudgetMonth(categoryId: string, month: string): Promise<void> {
  const id = budgetId(categoryId, month);
  if (ledger.get('budgets', id)) await repo.remove('budgets', id);
}

export async function setLastBudgetCelebrated(month: string): Promise<void> {
  const row = ledger.get('settings', 'L:last_budget_celebrated');
  await repo.save('settings', { ...(row ? writable(row) : {}), id: 'L:last_budget_celebrated', member_id: null, key: 'last_budget_celebrated', value: month });
}
