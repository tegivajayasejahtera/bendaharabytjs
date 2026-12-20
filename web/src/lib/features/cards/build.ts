// Shared row builders for feature actions (transactions created by bills, loans, goals, cards).
import { toBase, convert } from '$domain/money.js';
import { uuidv7 } from '$domain/uuid.js';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { rateAt } from '$lib/stores/selectors';
import type { Row, TxKind } from '$lib/api/types';

const STRIP = new Set(['version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'deleted_at', '_pending', '_local', 'ledger_id']);

/** Writable columns only (what repo.save expects together with the id). */
export function writable<T extends object>(row: T): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) if (!STRIP.has(k)) o[k] = v;
  return o;
}

export interface TxDraft {
  id?: string;
  kind: TxKind;
  date: string;
  account_id: string;
  to_account_id?: string | null;
  category_id?: string | null;
  amount: number;
  note?: string;
  tag_ids?: string[];
  member_id?: string;
  parent_id?: string | null;
  recurring_id?: string | null;
  occurrence_date?: string | null;
  loan_id?: string | null;
  instalment_no?: number | null;
  goal_id?: string | null;
}

function rateFor(code: string, date: string): number {
  if (code === 'IDR') return 1;
  return rateAt(code, date) ?? 1;
}

/** Full transaction row (SPEC §4.3) with base amounts computed like the server does. */
export function buildTx(d: TxDraft): Record<string, unknown> {
  const acc = ledger.get('accounts', d.account_id);
  const currency = acc?.currency ?? 'IDR';
  const rate = rateFor(currency, d.date);
  let toAmount: number | null = null;
  if (d.kind === 'transfer') {
    const to = ledger.get('accounts', d.to_account_id);
    const toCur = to?.currency ?? currency;
    toAmount = toCur === currency ? d.amount : convert(d.amount, currency, toCur, rate, rateFor(toCur, d.date));
  }
  return {
    id: d.id ?? uuidv7(),
    kind: d.kind,
    date: d.date,
    account_id: d.account_id,
    to_account_id: d.kind === 'transfer' ? (d.to_account_id ?? null) : null,
    category_id: d.kind === 'transfer' || d.kind === 'adjustment' ? null : (d.category_id ?? null),
    amount: d.amount,
    currency,
    rate_to_base: rate,
    base_amount: toBase(d.amount, currency, rate),
    to_amount: toAmount,
    orig_amount: null,
    orig_currency: null,
    member_id: d.member_id ?? session.memberId,
    note: d.note ?? '',
    tag_ids: d.tag_ids ?? [],
    parent_id: d.parent_id ?? null,
    recurring_id: d.recurring_id ?? null,
    occurrence_date: d.occurrence_date ?? null,
    loan_id: d.loan_id ?? null,
    instalment_no: d.instalment_no ?? null,
    goal_id: d.goal_id ?? null
  };
}

export function systemCategoryId(key: 'fee' | 'other_expense' | 'other_income'): string | null {
  return ledger.categories.find((c) => c.system_key === key && !c.archived)?.id ?? ledger.categories.find((c) => c.system_key === key)?.id ?? null;
}

export type Snapshot = Row;
