// In-memory ledger (SPEC §7.3). Live rows only (tombstones are dropped on pull). Hydrated from IndexedDB at boot,
// kept in sync by repo/sync via load()/apply(). Arrays are $state.raw and replaced wholesale for cheap updates.
import type {
  Account, Activity, Budget, CardStatement, Category, EntityMap, EntityName, Goal, Ledger, Loan, Member, RateRow,
  Receipt, Recurring, Row, Setting, Tag, Transaction
} from '$lib/api/types';
import { session } from './session.svelte';

export const SETTING_DEFAULTS: Record<string, unknown> = {
  base_currency: 'IDR',
  timezone: 'Asia/Makassar',
  week_start: 1,
  budget_alert_pct: 80,
  currencies: ['IDR'],
  last_budget_celebrated: null,
  last_account_id: null,
  quick_categories: null,
  cycle_start_day: 1,
  budget_method: 'custom',
  budget_groups_enabled: true,
  emergency_months: 3,
  show_remaining: false,
  warn_before_over: true,
  language: 'id',
  investment_targets: null
};

const PROP: Record<EntityName, string> = {
  ledgers: 'ledgers', members: 'members', accounts: 'accounts', categories: 'categories', tags: 'tags',
  transactions: 'transactions', receipts: 'receipts', budgets: 'budgets', recurring: 'recurring', goals: 'goals',
  loans: 'loans', card_statements: 'cardStatements', settings: 'settings', activities: 'activities'
};

const EMPTY: Transaction[] = [];

function cmpTx(a: Transaction, b: Transaction): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function sortRows(entity: EntityName, rows: Row[]): Row[] {
  const r = rows.slice();
  switch (entity) {
    case 'transactions':
      return (r as Transaction[]).sort(cmpTx);
    case 'accounts':
    case 'goals':
    case 'members':
      return (r as Account[]).sort((a, b) => a.sort - b.sort || (a.created_at < b.created_at ? -1 : 1));
    case 'categories':
      return (r as Category[]).sort((a, b) => a.sort - b.sort || (a.created_at < b.created_at ? -1 : 1));
    case 'activities':
      // Newest first: the Aktivitas page reads this array directly and groups by day.
      return (r as Activity[]).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : a.id < b.id ? 1 : -1));
    default:
      return r.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  }
}

class LedgerStore {
  ready = $state(false);
  /** Bumped on every change; selectors memoise on it. */
  rev = $state(0);

  ledgers = $state.raw<Ledger[]>([]);
  members = $state.raw<Member[]>([]);
  accounts = $state.raw<Account[]>([]);
  categories = $state.raw<Category[]>([]);
  tags = $state.raw<Tag[]>([]);
  /** Approved transactions only; every balance/report selector reads this array. */
  transactions = $state.raw<Transaction[]>([]);
  /** Pending or rejected transactions (business approvals); never included in balances. */
  pendingTransactions = $state.raw<Transaction[]>([]);
  receipts = $state.raw<Receipt[]>([]);
  budgets = $state.raw<Budget[]>([]);
  recurring = $state.raw<Recurring[]>([]);
  goals = $state.raw<Goal[]>([]);
  loans = $state.raw<Loan[]>([]);
  cardStatements = $state.raw<CardStatement[]>([]);
  settings = $state.raw<Setting[]>([]);
  activities = $state.raw<Activity[]>([]);
  rates = $state.raw<RateRow[]>([]);

  /** The ledger row (one per household). */
  get ledger(): Ledger | null {
    return this.ledgers[0] ?? null;
  }
  get setupDone(): boolean {
    return !!this.ledger?.setup_completed_at;
  }

  #maps = $derived.by(() => {
    const m = {} as Record<EntityName, Map<string, Row>>;
    for (const e of Object.keys(PROP) as EntityName[]) {
      m[e] = new Map((this as unknown as Record<string, Row[]>)[PROP[e]].map((r) => [r.id, r]));
    }
    return m;
  });

  #byMonth = $derived.by(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of this.transactions) {
      const k = t.date.slice(0, 7);
      const a = m.get(k);
      if (a) a.push(t);
      else m.set(k, [t]);
    }
    return m;
  });

  get<E extends EntityName>(entity: E, id: string | null | undefined): EntityMap[E] | undefined {
    if (!id) return undefined;
    return this.#maps[entity].get(id) as EntityMap[E] | undefined;
  }

  txByMonth(month: string): Transaction[] {
    return this.#byMonth.get(month) ?? EMPTY;
  }

  /** Setting value with SPEC defaults. memberScoped reads M:<member>:key for the signed-in member. */
  setting<T = unknown>(key: string, memberScoped = false): T {
    const id = memberScoped ? 'M:' + session.memberId + ':' + key : 'L:' + key;
    const row = this.#maps.settings.get(id) as Setting | undefined;
    if (row) return row.value as T;
    return (SETTING_DEFAULTS[key] ?? null) as T;
  }

  account(id: string | null | undefined) {
    return this.get('accounts', id);
  }
  category(id: string | null | undefined) {
    return this.get('categories', id);
  }
  member(id: string | null | undefined) {
    return this.get('members', id);
  }

  /** Replace everything (boot hydration, full resync). */
  load(data: Partial<Record<EntityName, Row[]>>, rates?: RateRow[]) {
    for (const e of Object.keys(PROP) as EntityName[]) {
      if (e === 'transactions') continue;
      (this as unknown as Record<string, Row[]>)[PROP[e]] = sortRows(e, data[e] ?? []);
    }
    const txs = (data.transactions ?? []) as Transaction[];
    this.transactions = sortRows('transactions', txs.filter((t) => (t.approval_status ?? 'approved') === 'approved')) as Transaction[];
    this.pendingTransactions = sortRows('transactions', txs.filter((t) => (t.approval_status ?? 'approved') !== 'approved')) as Transaction[];
    if (rates) this.rates = rates;
    this.rev++;
  }

  /** Merge upserts and removals for one entity. */
  apply(entity: EntityName, upserts: Row[], removedIds: string[] = []) {
    if (!upserts.length && !removedIds.length) return;
    if (entity === 'transactions') {
      const all = new Map<string, Transaction>();
      for (const t of [...this.transactions, ...this.pendingTransactions]) all.set(t.id, t);
      for (const id of removedIds) all.delete(id);
      for (const r of upserts as Transaction[]) all.set(r.id, r);
      const rows = [...all.values()];
      this.transactions = sortRows('transactions', rows.filter((t) => (t.approval_status ?? 'approved') === 'approved')) as Transaction[];
      this.pendingTransactions = sortRows('transactions', rows.filter((t) => (t.approval_status ?? 'approved') !== 'approved')) as Transaction[];
      this.rev++;
      return;
    }
    const prop = PROP[entity];
    const cur = (this as unknown as Record<string, Row[]>)[prop];
    const map = new Map(cur.map((r) => [r.id, r]));
    for (const id of removedIds) map.delete(id);
    for (const r of upserts) map.set(r.id, r);
    (this as unknown as Record<string, Row[]>)[prop] = sortRows(entity, [...map.values()]);
    this.rev++;
  }

  setRates(rates: RateRow[]) {
    this.rates = rates;
    this.rev++;
  }

  /** Look up a transaction regardless of approval status (pending edits / review). */
  getAnyTx(id: string | null | undefined): Transaction | undefined {
    if (!id) return undefined;
    return this.transactions.find((t) => t.id === id) ?? this.pendingTransactions.find((t) => t.id === id);
  }

  clear() {
    this.load({});
    this.ready = false;
  }
}

export const ledger = new LedgerStore();
