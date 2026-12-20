// Pure resolution for the Aktivitas detail sheet (feedback 11, the user, 2026-12-12).
// The row only carries a one-line summary; `detail` holds entity -> {count, ids[]} (ids capped at 20),
// so this turns those ids into readable Indonesian lines. No Svelte imports: the component passes a
// ledger lookup, which keeps the logic unit-testable (tests/unit/features.activityDetail.test.ts).
import type {
  Account, Activity, ActivityAction, ActivityKind, Budget, CardStatement, Category, EntityName, Goal,
  Ledger, Loan, Member, Receipt, Recurring, Row, Setting, Tag, Transaction
} from '$lib/api/types';
import { formatBytes, formatDate, formatMoney, formatMonth } from '$lib/i18n/format';
import { ACCOUNT_KIND_LABEL, FREQ_LABEL, LOAN_METHOD_LABEL } from '$lib/i18n/strings';
import { todayIn } from '$domain/date.js';
import { t } from '$lib/i18n/lang.svelte';

/** Resolves one row from the local ledger mirror; undefined means it was deleted since the log row. */
export type DetailLookup = (entity: EntityName, id: string) => Row | undefined;

export interface ActivityDetailLine {
  id: string;
  label: string;
  /** The row no longer exists (deleted); it is still counted in the group. */
  deleted: boolean;
}

export interface ActivityDetailGroup {
  entity: string;
  /** Indonesian group heading, e.g. "Transaksi". */
  label: string;
  /** Rows the activity claims for this entity (may exceed the stored ids). */
  count: number;
  lines: ActivityDetailLine[];
  /** count - ids.length, shown as "+N lainnya". */
  hidden: number;
}

export interface ActivityDetailModel {
  /** Indonesian action label: Ditambah / Diubah / Dihapus / Campuran. */
  action: string;
  /** Total records the activity touched (activity.count). */
  total: number;
  groups: ActivityDetailGroup[];
  /** Resolved lines actually listed (ids are capped at 20 per entity). */
  shown: number;
  /** Total records beyond the stored ids. */
  hidden: number;
}

/** Entity noun used as the group heading in the detail sheet. */
export const ENTITY_LABEL: Record<string, string> = {
  transactions: 'Transaksi', accounts: 'Akun', categories: 'Kategori', tags: 'Tag', receipts: 'Struk',
  budgets: 'Anggaran', recurring: 'Tagihan rutin', goals: 'Tujuan', loans: 'Pinjaman',
  card_statements: 'Tagihan kartu', settings: 'Pengaturan', members: 'Anggota', ledgers: 'Buku kas',
  activities: 'Aktivitas', conflict: 'Konflik'
};
const ENTITY_LABEL_EN: Record<string, string> = {
  transactions: 'Transactions', accounts: 'Accounts', categories: 'Categories', tags: 'Tags', receipts: 'Receipts',
  budgets: 'Budgets', recurring: 'Recurring bills', goals: 'Goals', loans: 'Loans',
  card_statements: 'Card statements', settings: 'Settings', members: 'Members', ledgers: 'Ledgers',
  activities: 'Activity', conflict: 'Conflicts'
};

/** Short Indonesian noun for the 'mixed' row subtitle. */
export const ENTITY_NOUN: Record<string, string> = {
  transactions: 'transaksi', accounts: 'akun', categories: 'kategori', tags: 'tag', receipts: 'struk',
  budgets: 'anggaran', recurring: 'tagihan rutin', goals: 'tujuan', loans: 'pinjaman',
  card_statements: 'tagihan kartu', settings: 'pengaturan', members: 'anggota', ledgers: 'buku kas'
};
const ENTITY_NOUN_EN: Record<string, string> = {
  transactions: 'transactions', accounts: 'accounts', categories: 'categories', tags: 'tags', receipts: 'receipts',
  budgets: 'budgets', recurring: 'recurring bills', goals: 'goals', loans: 'loans',
  card_statements: 'card statements', settings: 'settings', members: 'members', ledgers: 'ledgers'
};

export const ACTION_LABEL: Record<ActivityAction, string> = {
  created: 'Ditambah', updated: 'Diubah', deleted: 'Dihapus', mixed: 'Campuran'
};
const ACTION_LABEL_EN: Record<ActivityAction, string> = {
  created: 'Added', updated: 'Updated', deleted: 'Deleted', mixed: 'Mixed'
};

export const ACTIVITY_KIND_META: Record<ActivityKind, { icon: string; colour: string }> = {
  transactions: { icon: 'receipt', colour: 'cat-3' },
  accounts: { icon: 'wallet', colour: 'cat-3' },
  categories: { icon: 'tag', colour: 'cat-1' },
  tags: { icon: 'tag', colour: 'cat-5' },
  receipts: { icon: 'camera', colour: 'cat-9' },
  budgets: { icon: 'chart-bar', colour: 'cat-1' },
  recurring: { icon: 'repeat', colour: 'cat-4' },
  goals: { icon: 'target', colour: 'cat-2' },
  loans: { icon: 'hand-coins', colour: 'cat-6' },
  card_statements: { icon: 'credit-card', colour: 'cat-4' },
  settings: { icon: 'settings', colour: 'cat-0' },
  members: { icon: 'users', colour: 'cat-3' },
  ledgers: { icon: 'ledger', colour: 'cat-3' },
  mixed: { icon: 'checklist', colour: 'cat-0' },
  conflict: { icon: 'warning', colour: 'cat-4' }
};
export const ACTIVITY_KIND_FALLBACK = { icon: 'clock', colour: 'cat-0' };

/** Human label for a settings row key (falls back to the raw key). */
const SETTING_LABEL: Record<string, string> = {
  base_currency: 'Mata uang dasar',
  timezone: 'Zona waktu',
  week_start: 'Awal minggu',
  budget_alert_pct: 'Peringatan anggaran',
  currencies: 'Mata uang aktif',
  last_budget_celebrated: 'Perayaan anggaran',
  last_account_id: 'Akun terakhir',
  quick_categories: 'Kategori cepat'
};
const SETTING_LABEL_EN: Record<string, string> = {
  base_currency: 'Base currency',
  timezone: 'Time zone',
  week_start: 'Week start',
  budget_alert_pct: 'Budget alert',
  currencies: 'Active currencies',
  last_budget_celebrated: 'Budget celebration',
  last_account_id: 'Last account',
  quick_categories: 'Quick categories'
};
const DELETED_LABEL = () => t('sudah dihapus', 'deleted');

interface DetailRef { count: number; ids: string[] }

/** Normalise the synced `detail` JSON into entity -> {count, ids}. */
export function detailRefs(detail: Record<string, unknown> | null | undefined): [string, DetailRef][] {
  const out: [string, DetailRef][] = [];
  for (const [entity, raw] of Object.entries(detail ?? {})) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as { count?: unknown; ids?: unknown };
    const ids = Array.isArray(r.ids) ? r.ids.filter((x): x is string => typeof x === 'string') : [];
    const count = typeof r.count === 'number' && Number.isFinite(r.count) ? Math.max(0, Math.floor(r.count)) : ids.length;
    out.push([entity, { count, ids }]);
  }
  return out;
}

function categoryLabel(id: string | null, lookup: DetailLookup): string {
  if (!id) return '';
  const c = lookup('categories', id) as Category | undefined;
  if (!c) return DELETED_LABEL();
  const p = c.parent_id ? (lookup('categories', c.parent_id) as Category | undefined) : undefined;
  return p ? p.name + ' \u203a ' + c.name : c.name;
}

/** One readable Indonesian line for a resolved row. */
function lineLabel(entity: string, row: Row, lookup: DetailLookup, base: string): string {
  switch (entity) {
    case 'transactions': {
      const tx = row as Transaction;
      const cat = categoryLabel(tx.category_id, lookup);
      const kindLabel =
        tx.kind === 'transfer' ? t('Transfer', 'Transfer') :
        tx.kind === 'adjustment' ? t('Penyesuaian saldo', 'Balance adjustment') :
        tx.kind === 'income' ? t('Pemasukan', 'Income') : t('Pengeluaran', 'Expense');
      const parts = [formatDate(tx.date, { short: true }), cat || kindLabel, formatMoney(tx.amount, tx.currency)];
      if (tx.note.trim()) parts.push(tx.note.trim());
      return parts.join(' \u00b7 ');
    }
    case 'accounts': {
      const a = row as Account;
      return a.name + ' \u00b7 ' + t(ACCOUNT_KIND_LABEL[a.kind], ({ cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' } as Record<string, string>)[a.kind] ?? ACCOUNT_KIND_LABEL[a.kind]);
    }
    case 'categories':
      return categoryLabel((row as Category).id, lookup);
    case 'tags':
      return (row as Tag).name;
    case 'receipts': {
      const r = row as Receipt;
      const tx = lookup('transactions', r.tx_id) as Transaction | undefined;
      return t('Struk', 'Receipt') + (tx ? ' ' + formatDate(tx.date, { short: true }) : '') + ' \u00b7 ' + formatBytes(r.bytes);
    }
    case 'budgets': {
      const b = row as Budget;
      const cat = categoryLabel(b.category_id, lookup) || t('Tanpa kategori', 'Uncategorised');
      const money = formatMoney(b.amount, base);
      return b.month === '*' ? cat + ' \u00b7 ' + money + t('/bulan', '/month') : cat + ' \u00b7 ' + money + ' \u00b7 ' + formatMonth(b.month, { short: true });
    }
    case 'recurring': {
      const r = row as Recurring;
      return r.name + ' \u00b7 ' + formatMoney(r.amount, base) + ' \u00b7 ' + t(FREQ_LABEL[r.freq], ({ daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' } as Record<string, string>)[r.freq] ?? FREQ_LABEL[r.freq]);
    }
    case 'goals': {
      const g = row as Goal;
      return g.name + ' \u00b7 ' + t('target ', 'target ') + formatMoney(g.target_amount, base);
    }
    case 'loans': {
      const l = row as Loan;
      const direction = l.direction === 'payable' ? t('Hutang', 'Payable') : t('Piutang', 'Receivable');
      return l.counterparty + ' \u00b7 ' + direction + ' \u00b7 ' + formatMoney(l.principal, base) + ' \u00b7 ' + t(LOAN_METHOD_LABEL[l.method], ({ annuity: 'Annuity', flat: 'Flat interest', none: 'No interest' } as Record<string, string>)[l.method] ?? LOAN_METHOD_LABEL[l.method]);
    }
    case 'card_statements': {
      const s = row as CardStatement;
      const acct = lookup('accounts', s.account_id) as Account | undefined;
      return (acct?.name ?? t('Kartu', 'Card')) + ' \u00b7 ' + t('tagihan ', 'statement ') + formatMoney(s.amount, acct?.currency ?? base) + ' \u00b7 ' + formatDate(s.period_end, { short: true });
    }
    case 'settings': {
      const s = row as Setting;
      return SETTING_LABEL[s.key] ? t(SETTING_LABEL[s.key], SETTING_LABEL_EN[s.key] ?? SETTING_LABEL[s.key]) : s.key;
    }
    case 'members':
      return (row as Member).display_name;
    case 'ledgers':
      return (row as Ledger).name;
    default:
      return DELETED_LABEL();
  }
}

/** Resolve an activity row's `detail` into grouped, readable lines. Pure: all rows come from `lookup`. */
export function resolveActivityDetail(
  activity: Pick<Activity, 'ledger_id' | 'action' | 'count' | 'detail'>,
  lookup: DetailLookup
): ActivityDetailModel {
  const base = (lookup('ledgers', activity.ledger_id) as Ledger | undefined)?.base_currency ?? 'IDR';
  const groups: ActivityDetailGroup[] = [];
  for (const [entity, ref] of detailRefs(activity.detail)) {
    // Conflict notices only carry a count; their detail lives on the Konflik page.
    if (entity === 'conflict' && !ref.ids.length) continue;
    const lines: ActivityDetailLine[] = ref.ids.map((id) => {
      const row = lookup(entity as EntityName, id);
      return row
        ? { id, label: lineLabel(entity, row, lookup, base), deleted: false }
        : { id, label: DELETED_LABEL(), deleted: true };
    });
    groups.push({
      entity,
      label: ENTITY_LABEL[entity] ? t(ENTITY_LABEL[entity], ENTITY_LABEL_EN[entity] ?? ENTITY_LABEL[entity]) : entity,
      count: ref.count,
      lines,
      hidden: Math.max(0, ref.count - ref.ids.length)
    });
  }
  const shown = groups.reduce((n, g) => n + g.lines.length, 0);
  const hidden = groups.reduce((n, g) => n + g.hidden, 0);
  return { action: ACTION_LABEL[activity.action] ? t(ACTION_LABEL[activity.action], ACTION_LABEL_EN[activity.action] ?? ACTION_LABEL[activity.action]) : t('Campuran', 'Mixed'), total: activity.count, groups, shown, hidden };
}

/** "12 Des 2026, 14.05" in the household time zone (the list only shows relative time). */
export function formatActivityStamp(iso: string, tz?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const day = formatDate(todayIn(tz, d));
  const time = d
    .toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: tz })
    .replace(':', '.');
  return day + ', ' + time;
}

/** Subtitle suffix for a 'mixed' activity row: " · akun, anggaran, transaksi". */
export function mixedEntityNames(detail: Record<string, unknown> | null | undefined): string {
  const nouns = detailRefs(detail).map(([entity]) => ENTITY_NOUN[entity] ? t(ENTITY_NOUN[entity], ENTITY_NOUN_EN[entity] ?? ENTITY_NOUN[entity]) : '').filter(Boolean);
  return nouns.length > 1 ? ' \u00b7 ' + nouns.join(', ') : '';
}
