// Complete-row construction for writes (SPEC §6.3 step 1, §5.3.3 "full replacement"): defaults per DDL, derived
// base amounts, and the list of client-writable fields per entity.
import { toBase } from '$domain/money.js';
import type { EntityName, Row } from '$lib/api/types';

const SYNC_COLS = ['version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'deleted_at', 'ledger_id', 'id', '_pending', '_local'];

/** Fields a client may send. null = every non-sync column. */
const WRITABLE: Partial<Record<EntityName, string[]>> = {
  ledgers: ['name', 'setup_completed_at'],
  members: ['display_name', 'colour', 'sort']
};

export function wireData(entity: EntityName, row: Record<string, unknown>): Record<string, unknown> {
  const allow = WRITABLE[entity];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (allow) {
      if (allow.includes(k)) out[k] = v;
    } else if (!SYNC_COLS.includes(k)) out[k] = v;
  }
  return out;
}

type Defaults = Record<string, unknown>;

export function defaultsFor(entity: EntityName, today: string): Defaults {
  switch (entity) {
    case 'accounts':
      return {
        currency: 'IDR', opening_balance: 0, opening_date: today, owner_member_id: null, icon: 'wallet', colour: 'cat-0', include_in_total: 1,
        credit_limit: null, statement_day: null, due_day: null, min_payment_pct: 10, min_payment_floor: 50000, note: '', sort: 0, archived: 0
      };
    case 'categories':
      return { parent_id: null, icon: 'circle-ellipsis', colour: 'cat-0', system_key: null, sort: 0, archived: 0 };
    case 'tags':
      return { colour: 'cat-0' };
    case 'transactions':
      return {
        to_account_id: null, category_id: null, currency: 'IDR', rate_to_base: 1, to_amount: null, orig_amount: null, orig_currency: null, note: '', tag_ids: [],
        parent_id: null, recurring_id: null, occurrence_date: null, loan_id: null, instalment_no: null, goal_id: null
      };
    case 'receipts':
      return {};
    case 'budgets':
      return { carry_over: 0, start_month: null };
    case 'recurring':
      return {
        to_account_id: null, category_id: null, member_id: null, note: '', interval: 1, day_of_month: null, weekday: null, month_of_year: null, end_date: null,
        remind_days: 3, skipped_dates: [], active: 1
      };
    case 'goals':
      return { target_date: null, account_id: null, initial_amount: 0, icon: 'target', colour: 'cat-2', achieved_at: null, sort: 0, archived: 0 };
    case 'loans':
      return {
        annual_rate: 0, method: 'none', term_months: null, instalment: null, first_instalment_no: 1, pay_account_id: null, note: '', closed_at: null
      };
    case 'card_statements':
      return { min_payment: null };
    case 'settings':
      return { member_id: null };
    case 'activities':
      return { detail: {}, count: 0 };
    case 'members':
      return { colour: 'cat-3', role: 'member', sort: 0 };
    case 'ledgers':
      return {};
  }
}

/** Apply defaults and derived values. existing = current local row (full replacement semantics keep unspecified fields). */
export function completeRow(entity: EntityName, data: Record<string, unknown>, existing: Row | undefined, today: string): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...defaultsFor(entity, today), ...(existing ?? {}), ...data };
  if (entity === 'transactions') {
    const kind = merged.kind as string;
    const amount = Number(merged.amount);
    const rate = Number(merged.rate_to_base) || 1;
    merged.amount = amount;
    merged.rate_to_base = rate;
    merged.base_amount = toBase(amount, String(merged.currency), rate);
    if (kind === 'transfer' && (merged.to_amount === null || merged.to_amount === undefined)) merged.to_amount = amount;
    if (kind !== 'transfer') merged.to_amount = null;
    merged.tag_ids = Array.isArray(merged.tag_ids) ? merged.tag_ids : [];
  }
  return merged;
}
