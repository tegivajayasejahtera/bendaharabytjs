// Unit tests for the pure Aktivitas detail resolver (feedback 11, Ani, 2026-12-12).
// The sheet resolves activity.detail ids against the ledger; these fixtures keep it browser-free.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import {
  detailRefs, formatActivityStamp, mixedEntityNames, resolveActivityDetail, type DetailLookup
} from '$lib/features/audit/activityDetail';
import type { Activity, Row } from '$lib/api/types';
import ActivityDetail from '$lib/features/audit/ActivityDetail.svelte';
import { ledger } from '$lib/stores/ledger.svelte';

const row = (data: Record<string, unknown>) => data as unknown as Row;
const ledgerRow = row({ id: 'L1', name: 'Rumah Tangga', base_currency: 'IDR' });
const account = row({ id: 'a1', name: 'BCA', kind: 'bank', currency: 'IDR' });
const category = row({ id: 'c1', name: 'Makan & Minum', parent_id: null });
const sub = row({ id: 'c2', name: 'Jajan', parent_id: 'c1' });
const tx = row({
  id: 't1', kind: 'expense', date: '2026-12-12', category_id: 'c1', amount: 50000,
  currency: 'IDR', note: 'Nasi campur', account_id: 'a1'
});

function makeLookup(rows: Record<string, Row[]>): DetailLookup {
  return (entity, id) => rows[entity]?.find((r) => r.id === id);
}
const lookup = makeLookup({
  ledgers: [ledgerRow],
  accounts: [account],
  categories: [category, sub],
  transactions: [tx],
  budgets: [
    row({ id: 'b1', category_id: 'c1', month: '*', amount: 1500000 }),
    row({ id: 'b2', category_id: 'c1', month: '2026-12', amount: 500000 })
  ],
  recurring: [row({ id: 'r1', name: 'Sewa villa', amount: 4200000, freq: 'monthly' })],
  goals: [row({ id: 'g1', name: 'Dana darurat', target_amount: 10000000 })],
  loans: [row({ id: 'l1', counterparty: 'BRI', direction: 'payable', principal: 24000000, method: 'annuity' })],
  settings: [row({ id: 'L:timezone', key: 'timezone' })]
});

type DetailActivity = Pick<Activity, 'ledger_id' | 'kind' | 'action' | 'count' | 'detail'>;
const activity = (over: Partial<DetailActivity> = {}): DetailActivity => ({
  ledger_id: 'L1', kind: 'transactions', action: 'created', count: 1, detail: {},
  ...over
});

describe('activityDetail resolver', () => {
  it('renders the transaction line with date, category, amount and note', () => {
    const model = resolveActivityDetail(
      activity({ detail: { transactions: { count: 1, ids: ['t1'] } }, count: 1 }),
      lookup
    );
    expect(model.groups).toHaveLength(1);
    expect(model.groups[0]).toMatchObject({ entity: 'transactions', label: 'Transaksi', count: 1, hidden: 0 });
    expect(model.groups[0].lines[0]).toEqual({
      id: 't1', label: '12 Des \u00b7 Makan & Minum \u00b7 Rp 50.000 \u00b7 Nasi campur', deleted: false
    });
    expect(model.action).toBe('Ditambah');
    expect(model.total).toBe(1);
  });

  it('uses the subcategory path when the category has a parent', () => {
    const model = resolveActivityDetail(
      activity({ detail: { transactions: { count: 1, ids: ['t2'] } } }),
      makeLookup({ ledgers: [ledgerRow], categories: [category, sub], transactions: [row({ ...(tx as unknown as Record<string, unknown>), id: 't2', category_id: 'c2', note: '' })] })
    );
    expect(model.groups[0].lines[0].label).toBe('12 Des \u00b7 Makan & Minum \u203a Jajan \u00b7 Rp 50.000');
  });

  it('marks ids that no longer resolve as already deleted and still counts them', () => {
    const model = resolveActivityDetail(
      activity({ action: 'deleted', detail: { transactions: { count: 2, ids: ['t1', 'gone'] } }, count: 2 }),
      lookup
    );
    expect(model.groups[0].count).toBe(2);
    expect(model.groups[0].lines).toHaveLength(2);
    expect(model.groups[0].lines[1]).toEqual({ id: 'gone', label: 'sudah dihapus', deleted: true });
    expect(model.action).toBe('Dihapus');
  });

  it('notes the records beyond the capped ids', () => {
    const ids = Array.from({ length: 20 }, (_, i) => 't' + i);
    const model = resolveActivityDetail(activity({ detail: { transactions: { count: 25, ids } }, count: 25 }), lookup);
    expect(model.groups[0].hidden).toBe(5);
    expect(model.shown).toBe(20);
    expect(model.hidden).toBe(5);
    expect(model.total).toBe(25);
  });

  it('labels accounts, budgets, recurring, goals, loans and settings in Indonesian', () => {
    const model = resolveActivityDetail(activity({
      kind: 'mixed', action: 'mixed', count: 6,
      detail: {
        accounts: { count: 1, ids: ['a1'] },
        budgets: { count: 2, ids: ['b1', 'b2'] },
        recurring: { count: 1, ids: ['r1'] },
        goals: { count: 1, ids: ['g1'] },
        loans: { count: 1, ids: ['l1'] },
        settings: { count: 1, ids: ['L:timezone'] }
      }
    }), lookup);
    const line = (entity: string, i = 0) => model.groups.find((g) => g.entity === entity)!.lines[i].label;
    expect(line('accounts')).toBe('BCA \u00b7 Bank');
    expect(line('budgets', 0)).toBe('Makan & Minum \u00b7 Rp 1.500.000/bulan');
    expect(line('budgets', 1)).toBe('Makan & Minum \u00b7 Rp 500.000 \u00b7 Des 2026');
    expect(line('recurring')).toBe('Sewa villa \u00b7 Rp 4.200.000 \u00b7 Bulanan');
    expect(line('goals')).toBe('Dana darurat \u00b7 target Rp 10.000.000');
    expect(line('loans')).toBe('BRI \u00b7 Utang \u00b7 Rp 24.000.000 \u00b7 Anuitas');
    expect(line('settings')).toBe('Zona waktu');
    expect(model.action).toBe('Campuran');
  });

  it('skips a count-only conflict notice (its detail lives on the Konflik page)', () => {
    const model = resolveActivityDetail(
      activity({ kind: 'conflict', action: 'mixed', count: 2, detail: { conflict: { count: 2 } } }),
      lookup
    );
    expect(model.groups).toEqual([]);
    expect(model.total).toBe(2);
    expect(model.action).toBe('Campuran');
  });

  it('normalises malformed detail JSON', () => {
    expect(detailRefs({ transactions: { count: 3 } })).toEqual([['transactions', { count: 3, ids: [] }]]);
    expect(detailRefs({ transactions: { count: 2, ids: ['a', 7, 'b'] } })[0][1].ids).toEqual(['a', 'b']);
    expect(detailRefs({})).toEqual([]);
  });

  it('formats an absolute household-time stamp and the mixed subtitle', () => {
    const stamp = formatActivityStamp('2026-12-12T06:05:00.000Z', 'Asia/Makassar');
    expect(stamp).toContain('12 Des 2026');
    expect(stamp).toMatch(/14[.:]05/);
    expect(mixedEntityNames({ accounts: { count: 1, ids: [] }, budgets: { count: 1, ids: [] } })).toBe(' \u00b7 dompet, anggaran');
    expect(mixedEntityNames({ transactions: { count: 1, ids: [] } })).toBe('');
  });
});

describe('ActivityDetail sheet markup', () => {
  it('renders the sheet with resolved lines and the deleted marker', () => {
    ledger.clear();
    ledger.apply('ledgers', [ledgerRow], []);
    ledger.apply('accounts', [account], []);
    ledger.apply('categories', [category], []);
    ledger.apply('transactions', [tx], []);
    ledger.apply('members', [row({
      id: 'm1', display_name: 'Ani', colour: 'cat-3', role: 'owner', username: 'ani', sort: 0, ledger_id: 'L1'
    })], []);
    const a = {
      id: 'a1', ledger_id: 'L1', kind: 'transactions', action: 'created',
      summary: 'Menambah 2 transaksi', detail: { transactions: { count: 2, ids: ['t1', 'gone'] } }, count: 2,
      version: 1, created_at: '2026-12-12T06:05:00.000Z', created_by: 'm1', updated_at: '2026-12-12T06:05:00.000Z',
      updated_by: 'm1', deleted_at: null
    } as never;
    const out = render(ActivityDetail, { props: { open: true, activity: a } });
    expect(out.body).toContain('Detail aktivitas');
    expect(out.body).toContain('data-testid="activity-detail"');
    expect(out.body).toContain('Menambah 2 transaksi');
    expect(out.body).toContain('12 Des \u00b7 Makan &amp; Minum \u00b7 Rp 50.000 \u00b7 Nasi campur');
    expect(out.body).toContain('sudah dihapus');
    expect(out.body).toContain('data-testid="activity-detail-line"');
    expect(out.body).toContain('Ditambah');
  });
});