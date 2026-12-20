// Recurring bills & income (SPEC §8.9). "Bayar" creates a transaction linked by (recurring_id, occurrence_date).
import { repo } from '$lib/db/repo';
import { toast } from '$lib/stores/ui.svelte';
import { session } from '$lib/stores/session.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { haptic } from '$lib/motion/haptics';
import { formatMoney } from '$lib/i18n/format';
import { buildTx, writable } from '$lib/features/cards/build';
import type { Recurring, Transaction } from '$lib/api/types';

export async function saveRecurring(data: Record<string, unknown>): Promise<Recurring> {
  return (await repo.save('recurring', data)) as Recurring;
}

export async function removeRecurring(id: string): Promise<void> {
  const snap = ledger.get('recurring', id);
  await repo.remove('recurring', id);
  if (snap) toast('Tagihan dihapus', { action: { label: 'Urungkan', run: () => void repo.restore('recurring', snap) } });
}

export async function setRecurringActive(r: Recurring, active: boolean): Promise<void> {
  await repo.save('recurring', { ...writable(r), active: active ? 1 : 0 });
}

export interface PayOverrides { amount?: number; date?: string; account_id?: string }

export function paidTxOf(ruleId: string, date: string): Transaction | undefined {
  return ledger.transactions.find((t) => t.recurring_id === ruleId && t.occurrence_date === date);
}

/** Create the transaction for one occurrence. Safe to call twice: refuses when it is already paid. */
export async function payOccurrence(rule: Recurring, date: string, over: PayOverrides = {}): Promise<Transaction | null> {
  if (paidTxOf(rule.id, date)) {
    toast('Sudah dicatat.', { tone: 'info' });
    return null;
  }
  const row = buildTx({
    kind: rule.kind,
    date: over.date ?? session.today,
    account_id: over.account_id ?? rule.account_id,
    to_account_id: rule.to_account_id,
    category_id: rule.category_id,
    amount: over.amount ?? rule.amount,
    member_id: rule.member_id ?? session.memberId,
    note: rule.name,
    recurring_id: rule.id,
    occurrence_date: date
  });
  const tx = (await repo.save('transactions', row)) as Transaction;
  haptic('success');
  const acc = ledger.get('accounts', tx.account_id);
  toast((rule.kind === 'income' ? 'Dicatat: ' : 'Dibayar: ') + rule.name + ' · ' + formatMoney(tx.amount, acc?.currency ?? 'IDR'), {
    tone: 'success',
    action: { label: 'Urungkan', run: () => void repo.remove('transactions', tx.id) }
  });
  return tx;
}

function keepRecent(dates: string[]): string[] {
  return [...new Set(dates)].sort().slice(-24);
}

export async function skipOccurrence(rule: Recurring, date: string): Promise<void> {
  await repo.save('recurring', { ...writable(rule), skipped_dates: keepRecent([...(rule.skipped_dates ?? []), date]) });
  toast('Dilewati: ' + rule.name, {
    action: { label: 'Urungkan', run: () => void unskipOccurrence(ledger.get('recurring', rule.id) ?? rule, date) }
  });
}

export async function unskipOccurrence(rule: Recurring, date: string): Promise<void> {
  await repo.save('recurring', { ...writable(rule), skipped_dates: (rule.skipped_dates ?? []).filter((d) => d !== date) });
}
