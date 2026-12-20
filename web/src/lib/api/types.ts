// Row and payload types. Source of truth: SPEC §4.3 (DDL) and §5. Money = integer minor units.

export type ISODate = string; // YYYY-MM-DD (household local date)
export type ISOMonth = string; // YYYY-MM
export type ISOTime = string; // UTC ISO-8601 with ms

export type EntityName =
  | 'ledgers' | 'members' | 'accounts' | 'categories' | 'tags' | 'transactions' | 'receipts'
  | 'budgets' | 'recurring' | 'goals' | 'loans' | 'card_statements' | 'settings' | 'activities';

/** Entities mirrored in IndexedDB and in the in-memory ledger store. */
export const SYNC_ENTITIES: EntityName[] = [
  'ledgers', 'members', 'accounts', 'categories', 'tags', 'transactions', 'receipts',
  'budgets', 'recurring', 'goals', 'loans', 'card_statements', 'settings', 'activities'
];

export interface SyncCols {
  version: number;
  created_at: ISOTime;
  created_by: string | null;
  updated_at: ISOTime;
  updated_by: string | null;
  deleted_at: ISOTime | null;
}

/** Local-only fields, never sent to the server. */
export interface LocalCols {
  _pending?: number;
  _local?: boolean;
}

export type ColourToken = 'cat-0' | 'cat-1' | 'cat-2' | 'cat-3' | 'cat-4' | 'cat-5' | 'cat-6' | 'cat-7' | 'cat-8' | 'cat-9' | 'cat-10' | 'cat-11';
export type LedgerMode = 'personal' | 'couple' | 'business';
export type MemberRole = 'owner' | 'manager' | 'admin' | 'member' | 'viewer';
export type AccountKind = 'cash' | 'bank' | 'ewallet' | 'credit_card' | 'loan_payable' | 'loan_receivable';
export type CategoryKind = 'expense' | 'income';
export type SystemKey = 'fee' | 'other_expense' | 'other_income' | 'owner_capital' | 'owner_draw';
export type BudgetGroup = 'need' | 'want' | 'saving';
export type TxKind = 'expense' | 'income' | 'transfer' | 'adjustment';
export type RecurringKind = 'expense' | 'income' | 'transfer';
export type RecurringFreq = 'daily' | 'weekly' | 'monthly' | 'yearly';
export type LoanMethod = 'annuity' | 'flat' | 'none';
export type LoanDirection = 'payable' | 'receivable';

export interface Ledger extends SyncCols, LocalCols {
  id: string;
  name: string;
  mode: LedgerMode;
  base_currency: string;
  setup_completed_at: ISOTime | null;
  owner_user_id?: string | null;
  logo?: string;
  profile?: Record<string, unknown>;
  approval_required?: boolean | 0 | 1;
  approval_threshold?: number;
  review_threshold?: number;
  prive_account_id?: string | null;
  org_pin_enabled?: boolean;
}

export interface Member extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  username: string;
  display_name: string;
  colour: ColourToken;
  role: MemberRole;
  sort: number;
}

export interface Account extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  name: string;
  kind: AccountKind;
  currency: string;
  opening_balance: number;
  opening_date: ISODate;
  owner_member_id: string | null;
  icon: string;
  colour: ColourToken;
  include_in_total: 0 | 1;
  credit_limit: number | null;
  /** Non-empty = cards sharing one credit-limit pool (migration 003 §4.3). NULL = per-card limit. */
  limit_group: string | null;
  statement_day: number | null;
  due_day: number | null;
  min_payment_pct: number;
  min_payment_floor: number;
  note: string;
  sort: number;
  archived: 0 | 1;
}

export interface Category extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  parent_id: string | null;
  kind: CategoryKind;
  name: string;
  icon: string;
  colour: ColourToken;
  system_key: SystemKey | null;
  budget_group?: BudgetGroup | null;
  sort: number;
  archived: 0 | 1;
}

export interface Tag extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  name: string;
  colour: ColourToken;
}

export interface Transaction extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  kind: TxKind;
  date: ISODate;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  amount: number;
  currency: string;
  rate_to_base: number;
  base_amount: number;
  to_amount: number | null;
  orig_amount: number | null;
  orig_currency: string | null;
  member_id: string;
  note: string;
  tag_ids: string[];
  parent_id: string | null;
  recurring_id: string | null;
  occurrence_date: ISODate | null;
  loan_id: string | null;
  instalment_no: number | null;
  goal_id: string | null;
  approval_status?: 'approved' | 'pending' | 'rejected';
  approved_by?: string | null;
  approved_at?: ISOTime | null;
  rejection_reason?: string;
  seen_by?: string[];
  appreciated_by?: string[];
}

export interface Receipt extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  tx_id: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: number;
  width: number;
  height: number;
  sha256: string;
}

export interface Budget extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  category_id: string;
  month: string; // YYYY-MM or '*'
  amount: number;
  carry_over: 0 | 1;
  start_month: ISOMonth | null;
}

export interface Recurring extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  name: string;
  kind: RecurringKind;
  amount: number;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  member_id: string | null;
  note: string;
  freq: RecurringFreq;
  interval: number;
  day_of_month: number | null;
  weekday: number | null;
  month_of_year: number | null;
  start_date: ISODate;
  end_date: ISODate | null;
  remind_days: number;
  skipped_dates: string[];
  active: 0 | 1;
}

export interface Goal extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  name: string;
  target_amount: number;
  target_date: ISODate | null;
  account_id: string | null;
  initial_amount: number;
  icon: string;
  colour: ColourToken;
  achieved_at: ISOTime | null;
  sort: number;
  archived: 0 | 1;
}

export interface Loan extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  account_id: string;
  direction: LoanDirection;
  counterparty: string;
  principal: number;
  annual_rate: number;
  method: LoanMethod;
  term_months: number | null;
  instalment: number | null;
  due_day: number;
  start_date: ISODate;
  first_instalment_no: number;
  pay_account_id: string | null;
  note: string;
  closed_at: ISOTime | null;
}

export interface CardStatement extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  account_id: string;
  period_end: ISODate;
  amount: number;
  min_payment: number | null;
  due_date: ISODate;
}

/** One card inside a shared-limit group (SPEC §4.5 credit card, shared pool). */
export interface CardGroupBillCard {
  account_id: string;
  name: string;
  /** That card's own printed statement amount for the current combined cycle. */
  statementAmount: number;
  /** What this card owes now (drawn from the shared pool). */
  used: number;
  /** Transfers recorded against this card since its last close. */
  paid: number;
}

export type CardGroupStatus = 'lunas' | 'telat' | 'belum_lunas' | 'tanpa_tagihan';

/** Combined bill state for one shared-limit group of credit cards (selectors.cardGroupBill). */
export interface CardGroupBill {
  limit: number;
  used: number;
  /** groupLimit − used, reported raw: negative when the pool is over its limit. */
  available: number;
  statementAmount: number;
  paid: number;
  outstanding: number;
  dueDate: ISODate | null;
  lastClose: ISODate | null;
  status: CardGroupStatus;
  /** Remainder of this statement not paid yet; carried into the next combined statement. */
  carried: number;
  perCard: CardGroupBillCard[];
}

export interface Setting extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  member_id: string | null;
  key: string;
  value: unknown;
}

/** Synced activity log (migration 004, SPEC amendment A6). One row per user write batch. */
export type ActivityKind =
  | 'transactions' | 'accounts' | 'categories' | 'tags' | 'receipts' | 'budgets' | 'recurring' | 'goals'
  | 'loans' | 'card_statements' | 'settings' | 'members' | 'ledgers' | 'mixed' | 'conflict';
export type ActivityAction = 'created' | 'updated' | 'deleted' | 'mixed';

export interface Activity extends SyncCols, LocalCols {
  id: string;
  ledger_id: string;
  /** Entity the batch touched, 'mixed' for several at once, 'conflict' for a sync conflict notice. */
  kind: ActivityKind;
  action: ActivityAction;
  /** One Indonesian sentence, e.g. "Menambah 2 transaksi". */
  summary: string;
  /** entity → { count, ids[] } (ids capped at 20 per entity). */
  detail: Record<string, unknown>;
  count: number;
}

export interface EntityMap {
  ledgers: Ledger;
  members: Member;
  accounts: Account;
  categories: Category;
  tags: Tag;
  transactions: Transaction;
  receipts: Receipt;
  budgets: Budget;
  recurring: Recurring;
  goals: Goal;
  loans: Loan;
  card_statements: CardStatement;
  settings: Setting;
  activities: Activity;
}
export type Row = EntityMap[EntityName];

/** Writable fields = everything except sync + local columns. */
export type RowInput<E extends EntityName> = Omit<EntityMap[E], keyof SyncCols | keyof LocalCols | 'id' | 'ledger_id'> & {
  id?: string;
};

// ---------------------------------------------------------------- API payloads

export interface SpaceSummary {
  id: string;
  name: string;
  mode: LedgerMode;
  role: MemberRole;
  base_currency: string;
  logo: string;
  setup_completed_at: ISOTime | null;
  owner_user_id: string | null;
  is_owner: boolean;
  member_count: number;
  org_pin_enabled: boolean;
  review_threshold: number;
  approval_required: boolean;
  approval_threshold: number;
  profile: Record<string, unknown>;
}

export interface SpaceMember {
  id: string;
  display_name: string;
  colour: ColourToken;
  role: MemberRole;
  internal_role: MemberRole;
  is_self: boolean;
  is_owner: boolean;
  email?: string | null;
  joined_at: ISOTime;
}

export interface MeResponse {
  user: { id?: string; email?: string; username: string; display_name: string };
  member: { id: string; role: MemberRole; public_role?: MemberRole; display_name: string; colour: ColourToken };
  ledger: { id: string; name: string; mode: LedgerMode; base_currency: string; setup_completed_at: ISOTime | null; version: number; owner_user_id?: string | null; logo?: string; approval_required?: boolean; approval_threshold?: number; review_threshold?: number; prive_account_id?: string | null; org_pin_enabled?: boolean; profile?: Record<string, unknown> };
  ledgers: { id: string; name: string; role: MemberRole; mode?: LedgerMode }[];
  spaces?: SpaceSummary[];
  active_space_id?: string;
  pin?: { enabled: boolean; locked: boolean; timeout_minutes: number };
  org_pin?: { required: boolean; unlocked: boolean };
  server_time: ISOTime;
  today: ISODate;
  app_version: string;
  base_path: string;
  /** True for the first registered account (self-host instance admin): DB backup + global rates. */
  is_instance_admin?: boolean;
}

export interface PullResponse {
  since: number;
  cursor: number;
  has_more: boolean;
  server_time: ISOTime;
  changes: Partial<{ [E in EntityName]: EntityMap[E][] }>;
}

export interface OutboxOp {
  seq?: number;
  op_id: string;
  entity: EntityName;
  id: string;
  op: 'upsert' | 'delete';
  base_version: number;
  data?: Record<string, unknown>;
  client_at: ISOTime;
  state: 'queued' | 'inflight';
  attempts: number;
  last_error?: string;
}

export interface PushOpWire {
  op_id: string;
  entity: EntityName;
  id: string;
  op: 'upsert' | 'delete';
  base_version: number;
  client_at: ISOTime;
  data?: Record<string, unknown>;
}

export type PushStatus = 'applied' | 'duplicate' | 'conflict' | 'rejected' | 'gone';
export interface PushResult {
  op_id: string;
  status: PushStatus;
  id: string;
  version?: number;
  row?: Row;
  server?: Row;
  code?: string;
  error?: string;
}
export interface PushResponse { results: PushResult[]; server_time: ISOTime }

export type ConflictKind = 'conflict' | 'rejected' | 'gone';
export interface ConflictEntry {
  op_id: string;
  kind: ConflictKind;
  entity: EntityName;
  id: string;
  op: 'upsert' | 'delete';
  mine: Record<string, unknown> | null;
  server: Row | null;
  code?: string;
  error?: string;
  at: ISOTime;
}

export interface ReceiptBlob {
  id: string;
  tx_id: string;
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  sha256: string;
  state: 'pending' | 'uploaded';
  attempts: number;
  at: ISOTime;
}

export interface RateRow { code: string; date: ISODate; rate: number; source: 'auto' | 'manual' }
export interface RatesResponse {
  base: string;
  provider: string;
  rates: RateRow[];
  latest: Record<string, { date: ISODate; rate: number; source: 'auto' | 'manual' }>;
  last_fetch: { at: ISOTime; ok: boolean } | null;
}

export interface Page<T> { items: T[]; next_cursor: string | null }
