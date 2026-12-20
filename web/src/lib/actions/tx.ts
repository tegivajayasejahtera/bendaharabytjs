// Transaction actions (SPEC §7.3). Components write only through here -> repo -> outbox.
import { uuidv7 } from '$domain/uuid.js';
import { repo, type RepoOp } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { ui, toast } from '$lib/stores/ui.svelte';
import { balance, rateAt } from '$lib/stores/selectors';
import { formatMoney } from '$lib/i18n/format';
import { haptic } from '$lib/motion/haptics';
import { categoryName } from '$lib/features/transactions/labels';
import type { Row, Transaction, TxKind } from '$lib/api/types';

export interface TxDraft {
  id?: string;
  kind: Exclude<TxKind, 'adjustment'>;
  date: string;
  account_id: string;
  to_account_id?: string | null;
  category_id?: string | null;
  /** Minor units of the source account currency. */
  amount: number;
  /** Transfer: minor units received (defaults to amount). */
  to_amount?: number | null;
  rate_to_base?: number;
  orig_amount?: number | null;
  orig_currency?: string | null;
  member_id?: string;
  note?: string;
  tag_ids?: string[];
  /** Transfer fee in source account currency. */
  fee?: number;
  goal_id?: string | null;
}

function systemCategory(key: 'fee' | 'other_expense' | 'other_income') {
  return ledger.categories.find((c) => c.system_key === key);
}

function currencyOf(accountId: string): string {
  return ledger.account(accountId)?.currency ?? 'IDR';
}

function rateFor(accountId: string, date: string): number {
  const cur = currencyOf(accountId);
  return cur === 'IDR' ? 1 : (rateAt(cur, date) ?? 1);
}

function lastAccountOp(accountId: string): RepoOp[] {
  const id = 'M:' + session.memberId + ':last_account_id';
  if (!session.memberId || ledger.setting<string | null>('last_account_id', true) === accountId) return [];
  return [{ entity: 'settings', id, data: { id, member_id: session.memberId, key: 'last_account_id', value: accountId } }];
}

function feeChild(parentId: string, d: { account_id: string; date: string; member_id: string; fee: number; rate: number }, existingId?: string): RepoOp {
  const cat = systemCategory('fee');
  return {
    entity: 'transactions',
    id: existingId ?? uuidv7(),
    data: {
      kind: 'expense', date: d.date, account_id: d.account_id, category_id: cat?.id ?? null, amount: d.fee, currency: currencyOf(d.account_id),
      rate_to_base: d.rate, member_id: d.member_id, note: 'Biaya transfer', parent_id: parentId, tag_ids: []
    }
  };
}

export async function addTx(d: TxDraft): Promise<Transaction> {
  const id = d.id ?? uuidv7();
  const member_id = d.member_id ?? session.memberId;
  const rate = d.rate_to_base ?? rateFor(d.account_id, d.date);
  const data: Record<string, unknown> = {
    kind: d.kind, date: d.date, account_id: d.account_id, to_account_id: d.kind === 'transfer' ? (d.to_account_id ?? null) : null,
    category_id: d.kind === 'transfer' ? null : (d.category_id ?? null), amount: d.amount, currency: currencyOf(d.account_id), rate_to_base: rate,
    to_amount: d.kind === 'transfer' ? (d.to_amount ?? d.amount) : null, orig_amount: d.orig_amount ?? null, orig_currency: d.orig_currency ?? null,
    member_id, note: d.note ?? '', tag_ids: d.tag_ids ?? [], goal_id: d.goal_id ?? null
  };
  const ops: RepoOp[] = [{ entity: 'transactions', id, data }];
  if (d.kind === 'transfer' && d.fee && d.fee > 0) ops.push(feeChild(id, { account_id: d.account_id, date: d.date, member_id, fee: d.fee, rate }));
  ops.push(...lastAccountOp(d.account_id));
  const rows = await repo.batch(ops);
  return rows.find((r) => r.id === id) as Transaction;
}

export async function updateTx(id: string, d: TxDraft): Promise<void> {
  const existing = ledger.get('transactions', id);
  if (!existing) return;
  const member_id = d.member_id ?? existing.member_id;
  const rate = d.rate_to_base ?? (d.account_id === existing.account_id && d.date === existing.date ? existing.rate_to_base : rateFor(d.account_id, d.date));
  const data: Record<string, unknown> = {
    kind: d.kind, date: d.date, account_id: d.account_id, to_account_id: d.kind === 'transfer' ? (d.to_account_id ?? null) : null,
    category_id: d.kind === 'transfer' ? null : (d.category_id ?? null), amount: d.amount, currency: currencyOf(d.account_id), rate_to_base: rate,
    to_amount: d.kind === 'transfer' ? (d.to_amount ?? d.amount) : null, orig_amount: d.orig_amount ?? null, orig_currency: d.orig_currency ?? null,
    member_id, note: d.note ?? '', tag_ids: d.tag_ids ?? []
  };
  if (d.goal_id !== undefined) data.goal_id = d.goal_id;
  const ops: RepoOp[] = [{ entity: 'transactions', id, data }];
  const child = ledger.transactions.find((t) => t.parent_id === id && !t.loan_id);
  if (d.kind === 'transfer' && d.fee && d.fee > 0) ops.push(feeChild(id, { account_id: d.account_id, date: d.date, member_id, fee: d.fee, rate }, child?.id));
  else if (child) ops.push({ entity: 'transactions', id: child.id, delete: true });
  await repo.batch(ops);
}

/** Children of a transaction (transfer fee / loan interest). */
export function childrenOf(id: string): Transaction[] {
  return ledger.transactions.filter((t) => t.parent_id === id);
}

export interface DeletedSnapshot { rows: { entity: 'transactions'; row: Row }[]; receiptIds: string[] }

const receiptTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Delete a transaction with its children. Receipts are removed after the 5 s undo window. */
export async function deleteTx(id: string): Promise<DeletedSnapshot | null> {
  const tx = ledger.get('transactions', id);
  if (!tx) return null;
  const kids = childrenOf(id);
  const snap: DeletedSnapshot = {
    rows: [tx, ...kids].map((row) => ({ entity: 'transactions' as const, row: { ...row } as Row })),
    receiptIds: ledger.receipts.filter((r) => r.tx_id === id).map((r) => r.id)
  };
  await repo.batch([...kids, tx].map((t) => ({ entity: 'transactions' as const, id: t.id, delete: true })));
  if (snap.receiptIds.length) {
    receiptTimers.set(
      id,
      setTimeout(() => {
        receiptTimers.delete(id);
        void repo.batch(snap.receiptIds.map((rid) => ({ entity: 'receipts' as const, id: rid, delete: true })));
      }, 5600)
    );
  }
  return snap;
}

export async function undoDelete(snap: DeletedSnapshot): Promise<void> {
  const first = snap.rows[0]?.row;
  if (first) {
    const t = receiptTimers.get(first.id);
    if (t) {
      clearTimeout(t);
      receiptTimers.delete(first.id);
    }
  }
  for (const r of snap.rows) await repo.restore(r.entity, r.row);
}

export async function deleteTxWithUndo(id: string): Promise<void> {
  const tx = ledger.get('transactions', id);
  const snap = await deleteTx(id);
  if (!snap) return;
  haptic('delete');
  toast('Dihapus' + (tx ? ' \u00b7 ' + formatMoney(tx.amount, tx.currency) : ''), {
    action: {
      label: 'Urungkan',
      run: () => {
        void undoDelete(snap).then(() => haptic('success'));
      }
    },
    duration: 5000
  });
}

/** Long-press +: open the add sheet prefilled from this member's last transaction, dated today. */
export function repeatLast(): void {
  const last = ledger.transactions
    .filter((t) => t.created_by === session.memberId && !t.parent_id && (t.kind === 'expense' || t.kind === 'income' || t.kind === 'transfer'))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!last) {
    ui.openAdd();
    return;
  }
  ui.openAdd({ kind: last.kind, prefill: { ...last, date: session.today, id: undefined } });
}

/** "Ulangi" on the detail screen: save a copy dated today and say so. */
export async function duplicateTx(id: string): Promise<void> {
  const t = ledger.get('transactions', id);
  if (!t || t.kind === 'adjustment') return;
  const copy = await addTx({
    kind: t.kind, date: session.today, account_id: t.account_id, to_account_id: t.to_account_id, category_id: t.category_id, amount: t.amount,
    to_amount: t.to_amount, rate_to_base: undefined, orig_amount: t.orig_amount, orig_currency: t.orig_currency, member_id: session.memberId, note: t.note,
    tag_ids: t.tag_ids
  });
  haptic('success');
  toast('Tersimpan \u00b7 ' + formatMoney(copy.amount, copy.currency) + (t.category_id ? ' \u00b7 ' + categoryName(t.category_id) : ''), { tone: 'success' });
}

/** Statement "Sesuaikan saldo": one adjustment transaction with the difference (SPEC §8.10). */
export async function adjustBalance(accountId: string, actual: number): Promise<boolean> {
  const diff = actual - balance(accountId);
  if (diff === 0) return false;
  await repo.save('transactions', {
    kind: 'adjustment', date: session.today, account_id: accountId, amount: diff, currency: currencyOf(accountId), rate_to_base: rateFor(accountId, session.today),
    member_id: session.memberId, note: 'Penyesuaian saldo', tag_ids: []
  });
  return true;
}
