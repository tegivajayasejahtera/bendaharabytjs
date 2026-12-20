// Display helpers for transactions (titles, subtitles). Pure reads from the ledger store.
import { ledger } from '$lib/stores/ledger.svelte';
import { t } from '$lib/i18n/lang.svelte';
import type { Transaction } from '$lib/api/types';

export function categoryName(id: string | null | undefined): string {
  if (!id) return '';
  const c = ledger.category(id);
  return c ? c.name : t('(dihapus)', '(deleted)');
}

/** "Makan & Minum" or "Makan & Minum > Jajan & Kopi" style label for subcategories. */
export function categoryPath(id: string | null | undefined): string {
  if (!id) return '';
  const c = ledger.category(id);
  if (!c) return t('(dihapus)', '(deleted)');
  const p = c.parent_id ? ledger.category(c.parent_id) : null;
  return p ? p.name + ' \u203a ' + c.name : c.name;
}

export function accountName(id: string | null | undefined): string {
  if (!id) return '';
  const a = ledger.account(id);
  return a ? a.name : t('(dihapus)', '(deleted)');
}

export function memberName(id: string | null | undefined): string {
  return ledger.member(id)?.display_name ?? '';
}

export function txTitle(tx: Transaction): string {
  if (tx.kind === 'transfer') return tx.note || t('Transfer ke ', 'Transfer to ') + accountName(tx.to_account_id);
  if (tx.kind === 'adjustment') return tx.note || t('Penyesuaian saldo', 'Balance adjustment');
  return tx.note || categoryName(tx.category_id) || (tx.kind === 'income' ? t('Pemasukan', 'Income') : t('Pengeluaran', 'Expense'));
}

export function txSubtitle(tx: Transaction): string {
  const parts: string[] = [];
  if (tx.kind === 'transfer') parts.push(accountName(tx.account_id) + ' \u2192 ' + accountName(tx.to_account_id));
  else if (tx.kind === 'adjustment') parts.push(accountName(tx.account_id));
  else {
    if (tx.note) parts.push(categoryName(tx.category_id));
    parts.push(accountName(tx.account_id));
  }
  const m = memberName(tx.member_id);
  if (m) parts.push(m);
  return parts.filter(Boolean).join(' \u00b7 ');
}

/** Signed amount in the transaction currency for list display: expense negative, income positive. */
export function signedAmount(t: Transaction): number {
  if (t.kind === 'expense') return -t.amount;
  if (t.kind === 'transfer') return t.amount;
  return t.amount;
}

/** Same recurring occurrence or loan instalment recorded twice (SPEC §6.6 "Ganda?"). */
export function isDuplicateSuspect(t: Transaction): boolean {
  if (!t.recurring_id && !t.loan_id) return false;
  if (t.parent_id) return false;
  const key = (x: Transaction) => (x.recurring_id ? 'r:' + x.recurring_id + ':' + x.occurrence_date : 'l:' + x.loan_id + ':' + x.instalment_no);
  const k = key(t);
  const sameMonth = ledger.txByMonth(t.date.slice(0, 7));
  const mine = sameMonth.filter((x) => !x.parent_id && (x.recurring_id || x.loan_id) && key(x) === k);
  if (mine.length < 2) return false;
  const first = mine.slice().sort((a, b) => (a.created_at < b.created_at ? -1 : 1))[0];
  return first.id !== t.id;
}
