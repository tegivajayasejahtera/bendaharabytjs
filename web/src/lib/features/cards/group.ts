// Shared-limit card group helpers (SPEC §4.5 shared pool, the user's three BCA cards).
// A group is every live credit_card whose limit_group equals the current card's limit_group.
import { uuidv7 } from '$domain/uuid.js';
import { repo } from '$lib/db/repo';
import { toast } from '$lib/stores/ui.svelte';
import { session } from '$lib/stores/session.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { cardGroupBill } from '$lib/stores/selectors';
import { haptic } from '$lib/motion/haptics';
import { buildTx } from './build';
import type { Account } from '$lib/api/types';
import { t } from '$lib/i18n/lang.svelte';

/** Live credit-card accounts sharing the account's limit_group (empty when the card is ungrouped). */
export function groupCards(accountId: string): Account[] {
  const a = ledger.get('accounts', accountId);
  if (!a || a.kind !== 'credit_card' || !a.limit_group) return [];
  return ledger.accounts.filter((c) => !c.deleted_at && c.kind === 'credit_card' && c.limit_group === a.limit_group);
}

/** True when this card belongs to a shared pool of two or more cards. */
export function isGrouped(accountId: string): boolean {
  return groupCards(accountId).length > 1;
}

/** Display label from the group key: limit_group "bca" -> "BCA"; generic "gabungan" shows nothing. */
export function groupLabel(group: string | null | undefined): string {
  const g = String(group ?? '').trim();
  if (!g || g.toLowerCase() === 'gabungan') return '';
  return g.toUpperCase();
}

/** Source account most used for earlier payments to any card of the group, else the last account. */
export function suggestedGroupSource(cardIds: string[], lastAccountId: string | null): string | null {
  const ids = new Set(cardIds);
  const counts = new Map<string, number>();
  for (const t of ledger.transactions) {
    if (t.kind === 'transfer' && t.to_account_id && ids.has(t.to_account_id)) counts.set(t.account_id, (counts.get(t.account_id) ?? 0) + 1);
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

/**
 * Pay a shared-limit group: one transfer per card with outstanding > 0, same source account and date,
 * note "Bayar tagihan <card>". The first transfer is the parent; the rest share its id as parent_id so
 * the toast undo removes the whole batch together (one payment, several card rows).
 */
export async function payCardGroup(i: { accountId: string; fromAccountId: string; amount: number; date?: string }): Promise<string[]> {
  const bill = cardGroupBill(i.accountId);
  const cards = groupCards(i.accountId);
  if (!bill || !cards.length || i.amount <= 0) return [];
  const owed = new Map(bill.perCard.map((p) => [p.account_id, p.used]));
  // Waterfall: cover card 1 first, then card 2, … . Any excess beyond the whole group becomes card credit on the last card.
  let left = i.amount;
  const alloc: { card: Account; amount: number }[] = [];
  const ordered = [...cards].sort((a, b) => a.sort - b.sort || (a.name < b.name ? -1 : 1));
  for (const c of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, owed.get(c.id) ?? 0));
    if (take > 0) {
      alloc.push({ card: c, amount: take });
      left -= take;
    }
  }
  if (left > 0) {
    if (alloc.length) alloc[alloc.length - 1].amount += left;
    else alloc.push({ card: ordered[0], amount: left });
  }
  if (!alloc.length) return [];
  const date = i.date ?? session.today;
  const parentId = uuidv7();
  const rows = alloc.map((x, idx) =>
    buildTx({
      id: idx === 0 ? parentId : uuidv7(),
      kind: 'transfer',
      date,
      account_id: i.fromAccountId,
      to_account_id: x.card.id,
      amount: x.amount,
      note: 'Bayar tagihan ' + x.card.name,
      parent_id: idx === 0 ? null : parentId
    })
  );
  await repo.batch(rows.map((data) => ({ entity: 'transactions' as const, id: data.id as string, data })));
  const ids = rows.map((r) => r.id as string);
  const label = groupLabel(ledger.get('accounts', i.accountId)?.limit_group);
  haptic('success');
  toast(t('Tagihan ' + (label || 'gabungan') + ' dicatat', 'Bill ' + (label || 'combined') + ' recorded'), {
    tone: 'success',
    action: {
      label: t('Urungkan', 'Undo'),
      run: () => void repo.batch(ids.map((id) => ({ entity: 'transactions' as const, id, delete: true })))
    }
  });
  return ids;
}
