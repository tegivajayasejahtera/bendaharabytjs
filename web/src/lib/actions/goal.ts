// Savings goals (SPEC §8.13).
import { repo } from '$lib/db/repo';
import { toast } from '$lib/stores/ui.svelte';
import { session } from '$lib/stores/session.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { haptic } from '$lib/motion/haptics';
import { celebrate } from '$lib/motion/confetti';
import { formatMoney } from '$lib/i18n/format';
import { buildTx, systemCategoryId, writable } from '$lib/features/cards/build';
import type { Goal, Transaction } from '$lib/api/types';

export interface GoalInput {
  id?: string;
  name: string;
  target_amount: number;
  target_date: string | null;
  account_id: string | null;
  initial_amount: number;
  icon: string;
  colour: string;
}

export async function saveGoal(i: GoalInput): Promise<Goal> {
  const existing = i.id ? ledger.get('goals', i.id) : undefined;
  const sort = existing?.sort ?? Math.max(0, ...ledger.goals.map((g) => g.sort)) + 1;
  return (await repo.save('goals', {
    ...(existing ? writable(existing) : { achieved_at: null, archived: 0 }),
    ...i, sort
  })) as Goal;
}

export async function archiveGoal(g: Goal): Promise<void> {
  await repo.save('goals', { ...writable(g), archived: 1 });
}

export async function removeGoal(id: string): Promise<void> {
  const snap = ledger.get('goals', id);
  await repo.remove('goals', id);
  if (snap) toast('Tujuan dihapus', { action: { label: 'Urungkan', run: () => void repo.restore('goals', snap) } });
}

/** Tambah setoran: transfer into the goal's account, or an income tagged with the goal when it has no account. */
export async function contribute(i: { goal: Goal; amount: number; fromAccountId: string; toAccountId?: string | null; date?: string }): Promise<Transaction> {
  const date = i.date ?? session.today;
  const target = i.goal.account_id ?? i.toAccountId ?? null;
  let row: Record<string, unknown>;
  if (i.goal.account_id) {
    row = buildTx({ kind: 'transfer', date, account_id: i.fromAccountId, to_account_id: i.goal.account_id, amount: i.amount, note: 'Setoran ' + i.goal.name, goal_id: i.goal.id });
  } else {
    const cat = systemCategoryId('other_income');
    if (!cat) throw new Error('Kategori pemasukan tidak ditemukan.');
    row = buildTx({ kind: 'income', date, account_id: target ?? i.fromAccountId, category_id: cat, amount: i.amount, note: 'Setoran ' + i.goal.name, goal_id: i.goal.id });
  }
  const tx = (await repo.save('transactions', row)) as Transaction;
  haptic('success');
  toast('Setoran ' + formatMoney(i.amount, 'IDR') + ' untuk ' + i.goal.name, { tone: 'success', action: { label: 'Urungkan', run: () => void repo.remove('transactions', tx.id) } });
  return tx;
}

/** Set achieved_at once and celebrate. */
export async function markAchieved(g: Goal): Promise<void> {
  if (g.achieved_at) return;
  await repo.save('goals', { ...writable(g), achieved_at: new Date().toISOString() });
  toast('Tujuan ' + g.name + ' tercapai!', { tone: 'success', duration: 6000 });
  void celebrate();
}
