import { describe, it, expect } from 'vitest';
import { parseAmountToken, parseQuery, buildIndex, searchIndexed, groupByMonth, periodFrom, NO_FILTERS, isActive, type TxLike } from '../../src/lib/features/search/search';

const cats = [
  { id: 'c1', name: 'Makan & Minum' },
  { id: 'c1a', name: 'Jajan & Kopi', parent_id: 'c1' },
  { id: 'c2', name: 'Transportasi' }
];
const accounts = [{ id: 'a1', name: 'BCA Ani' }, { id: 'a2', name: 'Tunai Budi' }];
const tags = [{ id: 't1', name: 'liburan' }, { id: 't2', name: 'Kantor' }];
const members = [{ id: 'm1', display_name: 'Ani' }, { id: 'm2', display_name: 'Budi' }];

function tx(p: Partial<TxLike>): TxLike {
  return { id: 'x' + Math.random(), kind: 'expense', date: '2026-12-10', account_id: 'a1', to_account_id: null, category_id: 'c1', amount: 1000, base_amount: 1000, member_id: 'm1', note: '', tag_ids: [], ...p };
}
const rows: TxLike[] = [
  tx({ id: '1', note: 'Kopi susu Kenangan', category_id: 'c1a', amount: 32000, base_amount: 32000, date: '2026-12-09' }),
  tx({ id: '2', note: 'Bensin', category_id: 'c2', amount: 150000, base_amount: 150000, tag_ids: ['t1'], account_id: 'a2', member_id: 'm2', date: '2026-11-20' }),
  tx({ id: '3', note: 'Nasi campur', amount: 45000, base_amount: 45000, date: '2026-12-10' }),
  tx({ id: '4', kind: 'income', note: 'Gaji', category_id: null, amount: 15000000, base_amount: 15000000, date: '2026-12-01' }),
  tx({ id: '5', note: 'Dihapus', deleted_at: '2026-12-02T00:00:00Z' })
];
const index = buildIndex({ txs: rows, accounts, categories: cats, tags, members });
const find = (q: string, f = NO_FILTERS) => searchIndexed(index, q, f, '2026-12-10').map((t) => t.id);

describe('amount tokens', () => {
  it('parses plain, grouped and suffixed amounts', () => {
    expect(parseAmountToken('32000')).toBe(32000);
    expect(parseAmountToken('32.000')).toBe(32000);
    expect(parseAmountToken('32rb')).toBe(32000);
    expect(parseAmountToken('1,5jt')).toBe(1500000);
    expect(parseAmountToken('2jt')).toBe(2000000);
    expect(parseAmountToken('kopi')).toBeNull();
    expect(parseAmountToken('12,5')).toBeNull();
  });
  it('splits a query into terms, amounts and comparisons', () => {
    const p = parseQuery('kopi 32rb >100000 <=2jt #liburan');
    expect(p.terms).toEqual(['kopi', 'liburan']);
    expect(p.amounts[0].value).toBe(32000);
    expect(p.cmps).toEqual([{ op: '>', value: 100000 }, { op: '<=', value: 2000000 }]);
  });
});

describe('search', () => {
  it('finds notes and category names case- and diacritic-insensitively', () => {
    expect(find('KOPI')).toEqual(['1']);
    expect(find('jajan')).toEqual(['1']);
    expect(find('makan')).toEqual(expect.arrayContaining(['1', '3']));
    expect(find('Minum')).toEqual(expect.arrayContaining(['1']));
  });
  it('matches accounts, tags and members', () => {
    expect(find('tunai')).toEqual(['2']);
    expect(find('#liburan')).toEqual(['2']);
    expect(find('budi')).toEqual(['2']);
  });
  it('matches amounts in several notations', () => {
    expect(find('32rb')).toEqual(['1']);
    expect(find('32.000')).toEqual(['1']);
    expect(find('32000')).toEqual(['1']);
    expect(find('kopi 45rb')).toEqual([]);
  });
  it('supports comparisons', () => {
    expect(find('>100000').sort()).toEqual(['2', '4']);
    expect(find('<50000').sort()).toEqual(['1', '3']);
  });
  it('never returns deleted rows and applies filters', () => {
    expect(find('dihapus')).toEqual([]);
    expect(find('', { ...NO_FILTERS, kind: 'income' })).toEqual(['4']);
    expect(find('', { ...NO_FILTERS, tagId: 't1' })).toEqual(['2']);
    expect(find('', { ...NO_FILTERS, accountId: 'a2' })).toEqual(['2']);
    expect(find('', { ...NO_FILTERS, period: 'month' }).sort()).toEqual(['1', '3', '4']);
    expect(find('', { ...NO_FILTERS, categoryId: 'c2' })).toEqual(['2']);
  });
  it('computes period starts', () => {
    expect(periodFrom('month', '2026-12-10')).toBe('2026-12-01');
    expect(periodFrom('3m', '2026-12-10')).toBe('2026-10-01');
    expect(periodFrom('year', '2026-12-10')).toBe('2026-01-01');
    expect(periodFrom('all', '2026-12-10')).toBeNull();
    expect(isActive('', NO_FILTERS)).toBe(false);
    expect(isActive('x', NO_FILTERS)).toBe(true);
  });
  it('groups results by month with expense totals', () => {
    const g = groupByMonth(rows.filter((r) => !r.deleted_at).sort((a, b) => (a.date < b.date ? 1 : -1)));
    expect(g.map((x) => x.month)).toEqual(['2026-12', '2026-11']);
    expect(g[0].expense).toBe(77000);
    expect(g[0].items).toHaveLength(3);
  });
  it('searches 20k transactions in well under 100 ms', () => {
    const big: TxLike[] = [];
    for (let i = 0; i < 20000; i++) big.push(tx({ id: 'b' + i, note: i % 50 === 0 ? 'kopi ' + i : 'belanja ' + i, amount: 1000 + i, base_amount: 1000 + i, date: '2026-' + String((i % 12) + 1).padStart(2, '0') + '-10' }));
    const idx = buildIndex({ txs: big, accounts, categories: cats, tags, members });
    const t0 = performance.now();
    const r = searchIndexed(idx, 'kopi', NO_FILTERS, '2026-12-10');
    const ms = performance.now() - t0;
    expect(r.length).toBe(400);
    expect(ms).toBeLessThan(100);
  });
});
