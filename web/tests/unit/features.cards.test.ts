import { describe, it, expect } from 'vitest';
import { statementHistory, groupStatementHistory, dueAfter, stmtDate } from '../../src/lib/features/cards/history';
import { describeRule, nextOccurrence, periodStatus, type RuleLike } from '../../src/lib/features/recurring/schedule';
import { exportRange, exportUrl } from '../../src/lib/features/export/range';

const card = { id: 'card', currency: 'IDR', opening_balance: 0, statement_day: 25, due_day: 10 };
const exp = (date: string, amount: number) => ({ kind: 'expense', account_id: 'card', to_account_id: null, amount, to_amount: null, date });

describe('credit card statement history', () => {
  it('clamps statement and due dates to the month length', () => {
    expect(stmtDate(2026, 2, 31)).toBe('2026-02-28');
    expect(stmtDate(2028, 2, 31)).toBe('2028-02-29');
    expect(dueAfter('2026-11-25', 10)).toBe('2026-12-10');
    expect(dueAfter('2026-11-05', 10)).toBe('2026-11-10');
    expect(dueAfter('2026-01-31', 31)).toBe('2026-02-28');
  });
  it('builds statements newest first with payments and status', () => {
    const txs = [
      exp('2026-10-20', 1000000),
      exp('2026-11-20', 2000000),
      exp('2026-11-24', 500000),
      exp('2026-12-01', 300000),
      { kind: 'transfer', account_id: 'bank', to_account_id: 'card', amount: 1000000, to_amount: 1000000, date: '2026-12-05' },
      { kind: 'transfer', account_id: 'bank', to_account_id: 'card', amount: 1000000, to_amount: 1000000, date: '2026-11-08' }
    ];
    const rows = statementHistory(card, txs, [], '2026-11-25', '2026-12-10', 3);
    expect(rows[0]).toMatchObject({ periodEnd: '2026-11-25', amount: 2500000 - 0, paid: 1000000, dueDate: '2026-12-10', status: 'belum' });
    // October statement (printed 10-25): 1,000,000 owed, paid 1,000,000 on 11-08
    expect(rows[1]).toMatchObject({ periodEnd: '2026-10-25', amount: 1000000, paid: 1000000, status: 'lunas' });
  });
  it('marks an unpaid past-due statement telat and honours bank overrides', () => {
    const txs = [exp('2026-10-20', 800000)];
    const base = statementHistory(card, txs, [], '2026-10-25', '2026-12-10', 1);
    expect(base[0].status).toBe('telat');
    const over = statementHistory(card, txs, [{ account_id: 'card', period_end: '2026-10-25', amount: 900000 }], '2026-10-25', '2026-12-10', 1);
    expect(over[0].amount).toBe(900000);
    expect(statementHistory(card, txs, [], null, '2026-12-10')).toEqual([]);
  });
});

describe('shared-limit group statement history', () => {
  const group = [
    { id: 'c1', statement_day: 25, due_day: 11 },
    { id: 'c2', statement_day: 25, due_day: 11 },
    { id: 'c3', statement_day: 25, due_day: 11 }
  ];
  const spend = (account_id: string, amount: number, date: string) => ({
    kind: 'expense', account_id, to_account_id: null, amount, to_amount: null, date
  });
  it('sums the three cards into one statement per cycle and sums the payment', () => {
    const txs = [
      spend('c1', 2000000, '2026-11-10'),
      spend('c2', 1000000, '2026-11-12'),
      spend('c3', 1000000, '2026-11-14'),
      { kind: 'transfer', account_id: 'bank', to_account_id: 'c1', amount: 1500000, to_amount: 1500000, date: '2026-12-01' }
    ];
    const rows = groupStatementHistory(group, txs, [], '2026-11-25', '2026-12-10', 3);
    expect(rows[0]).toMatchObject({ periodEnd: '2026-11-25', amount: 4000000, paid: 1500000, dueDate: '2026-12-11', status: 'belum' });
    expect(rows).toHaveLength(1); // earlier cycles had no spending and no payment
  });
  it('honours per-card bank overrides and marks a fully paid cycle lunas', () => {
    const txs = [
      spend('c1', 2000000, '2026-11-10'),
      spend('c2', 1000000, '2026-11-12'),
      spend('c3', 1000000, '2026-11-14')
    ];
    const over = [{ account_id: 'c1', period_end: '2026-11-25', amount: 2500000, deleted_at: null }];
    const open = groupStatementHistory(group, txs, over, '2026-11-25', '2026-12-10', 2);
    expect(open[0].amount).toBe(4500000);
    const paid = groupStatementHistory(group, [...txs, { kind: 'transfer', account_id: 'bank', to_account_id: 'c2', amount: 4500000, to_amount: 4500000, date: '2026-12-02' }], over, '2026-11-25', '2026-12-10', 2);
    expect(paid[0].status).toBe('lunas');
    expect(groupStatementHistory(group, txs, [], null, '2026-12-10')).toEqual([]);
  });
});

const rule = (p: Partial<RuleLike>): RuleLike => ({
  id: 'r1', freq: 'monthly', interval: 1, day_of_month: 20, weekday: null, month_of_year: null, start_date: '2026-01-01', end_date: null, skipped_dates: [], active: 1, ...p
});

describe('recurring helpers', () => {
  it('describes rules in Indonesian', () => {
    expect(describeRule(rule({}))).toBe('Tiap bulan tanggal 20');
    expect(describeRule(rule({ day_of_month: 31 }))).toBe('Tiap bulan akhir bulan');
    expect(describeRule(rule({ freq: 'weekly', weekday: 1, day_of_month: null }))).toBe('Tiap Senin');
    expect(describeRule(rule({ freq: 'daily', interval: 2 }))).toBe('Tiap 2 hari');
    expect(describeRule(rule({ freq: 'yearly', month_of_year: 12, day_of_month: 25 }))).toBe('Tiap tahun 25 Desember');
  });
  it('finds the next unpaid occurrence and the period status', () => {
    const today = '2026-12-10';
    expect(nextOccurrence(rule({}), today, [])).toBe('2026-12-20');
    expect(nextOccurrence(rule({}), today, [{ recurring_id: 'r1', occurrence_date: '2026-12-20' }])).toBe('2027-01-20');
    expect(nextOccurrence(rule({ skipped_dates: ['2026-12-20'] }), today, [])).toBe('2027-01-20');
    expect(periodStatus(rule({}), today, [])).toBe('telat'); // November 20 is unpaid
    const paidNov = [{ recurring_id: 'r1', occurrence_date: '2026-11-20' }, { recurring_id: 'r1', occurrence_date: '2026-10-20' }, { recurring_id: 'r1', occurrence_date: '2026-09-20' }];
    expect(periodStatus(rule({ start_date: '2026-09-01' }), today, paidNov)).toBe('belum');
    expect(periodStatus(rule({ start_date: '2026-09-01' }), today, [...paidNov, { recurring_id: 'r1', occurrence_date: '2026-12-20' }])).toBe('lunas');
    expect(periodStatus(rule({ active: 0 }), today, [])).toBeNull();
  });
});

describe('export ranges', () => {
  it('maps periods to dates and urls', () => {
    expect(exportRange('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(exportRange('year', '2026-12-10')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(exportRange('all', '2026-12-10')).toEqual({ from: null, to: null });
    expect(exportRange('range', '2026-12-10', '2026-01-01', '2026-03-31')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(exportUrl('csv', { from: '2026-01-01', to: '2026-01-31' })).toBe('/api/export.csv?from=2026-01-01&to=2026-01-31');
    expect(exportUrl('xlsx', { from: null, to: null })).toBe('/api/export.xlsx');
  });
});
