// Credit-card actions (SPEC §8.11). A payment is a transfer, never an expense.
import { repo } from '$lib/db/repo';
import { toast } from '$lib/stores/ui.svelte';
import { session } from '$lib/stores/session.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { haptic } from '$lib/motion/haptics';
import { buildTx } from '$lib/features/cards/build';
import type { Transaction } from '$lib/api/types';

export async function payCard(i: { cardId: string; fromAccountId: string; amount: number; date?: string }): Promise<Transaction> {
  const card = ledger.get('accounts', i.cardId);
  const row = buildTx({
    kind: 'transfer',
    date: i.date ?? session.today,
    account_id: i.fromAccountId,
    to_account_id: i.cardId,
    amount: i.amount,
    note: 'Bayar tagihan ' + (card?.name ?? 'kartu')
  });
  const tx = (await repo.save('transactions', row)) as Transaction;
  haptic('success');
  toast('Tagihan ' + (card?.name ?? 'kartu') + ' dicatat', { tone: 'success', action: { label: 'Urungkan', run: () => void repo.remove('transactions', tx.id) } });
  return tx;
}

export const statementId = (accountId: string, periodEnd: string) => 'cs:' + accountId + ':' + periodEnd;

export async function saveStatement(i: { accountId: string; periodEnd: string; amount: number; minPayment: number | null; dueDate: string }): Promise<void> {
  const id = statementId(i.accountId, i.periodEnd);
  await repo.save('card_statements', { id, account_id: i.accountId, period_end: i.periodEnd, amount: i.amount, min_payment: i.minPayment, due_date: i.dueDate });
}

export async function removeStatement(accountId: string, periodEnd: string): Promise<void> {
  const id = statementId(accountId, periodEnd);
  if (ledger.get('card_statements', id)) await repo.remove('card_statements', id);
}

/** Source account most used for earlier payments to this card, else the member's last account. */
export function suggestedSource(cardId: string, lastAccountId: string | null): string | null {
  const counts = new Map<string, number>();
  for (const t of ledger.transactions) {
    if (t.kind === 'transfer' && t.to_account_id === cardId) counts.set(t.account_id, (counts.get(t.account_id) ?? 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const ok = (id: string | null | undefined) => {
    const a = id ? ledger.get('accounts', id) : undefined;
    return !!a && !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind);
  };
  if (ok(best)) return best!;
  if (ok(lastAccountId)) return lastAccountId;
  return ledger.accounts.find((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind))?.id ?? null;
}
