// Loans, debts and receivables (SPEC §4.5 "Bayar cicilan", §8.12).
import { repo } from '$lib/db/repo';
import { uuidv7 } from '$domain/uuid.js';
import { schedule, splitPayment } from '$domain/loan.js';
import { toast } from '$lib/stores/ui.svelte';
import { session } from '$lib/stores/session.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { haptic } from '$lib/motion/haptics';
import { formatMoney } from '$lib/i18n/format';
import { buildTx, systemCategoryId, writable } from '$lib/features/cards/build';
import type { Loan, LoanDirection, LoanMethod, Transaction } from '$lib/api/types';

export interface LoanInput {
  direction: LoanDirection;
  counterparty: string;
  principal: number;
  /** Outstanding amount now (<= principal). */
  remaining: number;
  annual_rate: number;
  method: LoanMethod;
  term_months: number | null;
  instalment: number | null;
  due_day: number;
  start_date: string;
  pay_account_id: string | null;
  note: string;
}

/** First instalment number that is still to be recorded: instalments already past their due date are "sebelum dicatat". */
export function firstInstalmentNo(l: Pick<LoanInput, 'principal' | 'remaining' | 'annual_rate' | 'method' | 'term_months' | 'instalment' | 'due_day' | 'start_date'>, today = session.today): number {
  if (l.remaining >= l.principal) return 1;
  const rows = schedule({ id: 'tmp', account_id: 'tmp', direction: 'payable', first_instalment_no: 1, deleted_at: null, ...l }, [], today) as { dueDate: string }[];
  const passed = rows.filter((r) => r.dueDate < today).length;
  return Math.min(rows.length, passed + 1);
}

export function loanAccountKind(d: LoanDirection) {
  return d === 'payable' ? 'loan_payable' : 'loan_receivable';
}

export async function createLoan(i: LoanInput): Promise<{ loanId: string; accountId: string }> {
  const accountId = uuidv7();
  const loanId = uuidv7();
  const sort = Math.max(0, ...ledger.accounts.map((a) => a.sort)) + 1;
  await repo.batch([
    {
      entity: 'accounts', id: accountId,
      data: {
        id: accountId, name: i.counterparty, kind: loanAccountKind(i.direction), currency: 'IDR',
        opening_balance: i.direction === 'payable' ? -i.remaining : i.remaining, opening_date: session.today, owner_member_id: null,
        icon: 'hand-coins', colour: i.direction === 'payable' ? 'cat-6' : 'cat-2', include_in_total: 1, credit_limit: null, statement_day: null,
        due_day: null, min_payment_pct: 10, min_payment_floor: 0, note: '', sort, archived: 0
      }
    },
    {
      entity: 'loans', id: loanId,
      data: {
        id: loanId, account_id: accountId, direction: i.direction, counterparty: i.counterparty, principal: i.principal, annual_rate: i.annual_rate,
        method: i.method, term_months: i.term_months, instalment: i.instalment, due_day: i.due_day, start_date: i.start_date,
        first_instalment_no: firstInstalmentNo(i), pay_account_id: i.pay_account_id, note: i.note, closed_at: null
      }
    }
  ]);
  return { loanId, accountId };
}

/** Edit terms; principal, remaining and direction are fixed after creation (they define the account). */
export async function updateLoan(loan: Loan, p: Pick<LoanInput, 'counterparty' | 'annual_rate' | 'method' | 'term_months' | 'instalment' | 'due_day' | 'pay_account_id' | 'note'>): Promise<void> {
  const acc = ledger.get('accounts', loan.account_id);
  const ops: { entity: 'loans' | 'accounts'; id: string; data: Record<string, unknown> }[] = [
    { entity: 'loans', id: loan.id, data: { ...writable(loan), ...p } }
  ];
  if (acc && acc.name !== p.counterparty) ops.push({ entity: 'accounts', id: acc.id, data: { ...writable(acc), name: p.counterparty } });
  await repo.batch(ops);
}

export async function closeLoan(loan: Loan): Promise<void> {
  await repo.save('loans', { ...writable(loan), closed_at: new Date().toISOString() });
  toast('Pinjaman ditandai lunas.', { tone: 'success' });
  haptic('success');
}

export function loanTxCount(loan: Loan): number {
  return ledger.transactions.filter((t) => t.account_id === loan.account_id || t.to_account_id === loan.account_id).length;
}

/** Delete a loan together with its account; only possible when nothing has been booked on it. */
export async function deleteLoan(loan: Loan): Promise<boolean> {
  if (loanTxCount(loan) > 0) return false;
  await repo.batch([
    { entity: 'loans', id: loan.id, delete: true },
    { entity: 'accounts', id: loan.account_id, delete: true }
  ]);
  return true;
}

export interface PayInput { loan: Loan; k: number | null; amount: number; fromAccountId: string; date?: string }

/** Bayar cicilan #k (k=null: extra payment outside the schedule, no interest split). */
export async function payInstalment(i: PayInput): Promise<string[]> {
  const { loan } = i;
  const payable = loan.direction === 'payable';
  const date = i.date ?? session.today;
  const split = i.k == null ? { principal: i.amount, interest: 0 } : splitPayment(loan, i.k, i.amount);
  const tid = uuidv7();
  const link = i.k == null ? {} : { loan_id: loan.id, instalment_no: i.k };
  const main = buildTx({
    id: tid, kind: 'transfer', date,
    account_id: payable ? i.fromAccountId : loan.account_id,
    to_account_id: payable ? loan.account_id : i.fromAccountId,
    amount: split.principal,
    note: (i.k == null ? 'Bayar ' : 'Cicilan #' + i.k + ' ') + loan.counterparty,
    ...link
  });
  const ops: { entity: 'transactions'; id: string; data: Record<string, unknown> }[] = [{ entity: 'transactions', id: tid, data: main }];
  const ids = [tid];
  if (split.interest > 0) {
    const cat = systemCategoryId(payable ? 'fee' : 'other_income');
    if (!cat) throw new Error('Kategori untuk biaya administrasi dan bunga tidak ditemukan.');
    const cid = uuidv7();
    ids.push(cid);
    ops.push({
      entity: 'transactions', id: cid,
      data: buildTx({
        id: cid, kind: payable ? 'expense' : 'income', date, account_id: i.fromAccountId, category_id: cat, amount: split.interest,
        note: 'Bunga ' + loan.counterparty + (i.k != null ? ' #' + i.k : ''), parent_id: tid, ...link
      })
    });
  }
  await repo.batch(ops);
  haptic('success');
  const label = i.k == null ? 'Pembayaran' : 'Cicilan #' + i.k;
  toast(label + ' dicatat · ' + formatMoney(i.amount, 'IDR'), {
    tone: 'success',
    action: { label: 'Urungkan', run: () => void repo.batch(ids.map((id) => ({ entity: 'transactions' as const, id, delete: true }))) }
  });
  return ids;
}

/** Account balance is the truth (|balance| = remaining). */
export function nextUnpaid(rows: { k: number; status: string }[]): { k: number; status: string } | undefined {
  return rows.find((r) => r.status !== 'lunas' && r.status !== 'sebelum_dicatat');
}

export type { Transaction };
