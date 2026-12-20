import { describe, expect, it } from 'vitest';
import {
  backoffMs, classifyStatus, extractCreatedId, hasTempRef, matchesPrefix, remapOp, remapPath, remapValue,
  tempIdFor,
} from '$lib/features/v3-offline/queue';
import { cacheKeyFor } from '$lib/features/v3-offline/store';
import {
  assetSummary, findListItem, investSummary, listItems, optimisticApprovalReject, optimisticApprovalRemove,
  optimisticAsset, optimisticAssetsDelete, optimisticAssetsUpsert, optimisticDcaItem, optimisticInfoItem,
  optimisticInvestment, optimisticInvestmentTargets, optimisticInvestmentsDelete, optimisticInvestmentsUpsert,
  optimisticInviteRevoke, optimisticJournalItem, optimisticMemberRemove, optimisticMemberRole,
  optimisticPriveAccount, optimisticPriveTransfer, optimisticReviewAppreciated, optimisticReviewSeen,
  optimisticScheduleItem, optimisticSimulationItem, optimisticSpaceUpdate, optimisticTradeItem,
  optimisticTradeOnInvestments, optimisticTradesUpsert, optimisticTradeInvestment, removeListItem,
  simComputed, upsertListItem,
} from '$lib/features/v3-offline/optimistic';

describe('offline queue helpers', () => {
  it('mints unique temp ids that cannot collide with server ids', () => {
    const a = tempIdFor('asset');
    const b = tempIdFor('asset');
    expect(a.startsWith('tmp-asset-')).toBe(true);
    expect(a).not.toBe(b);
  });

  it('remaps temp ids in paths, bodies and queued op descriptors', () => {
    const map = { 'tmp-sch-a': 'srv-a', 'tmp-inv-b': 'srv-b' };
    expect(remapPath('/schedule/tmp-sch-a', map)).toBe('/schedule/srv-a');
    expect(remapPath('/investments/tmp-inv-b/trades?x=tmp-inv-b', map)).toBe('/investments/srv-b/trades?x=srv-b');
    expect(remapValue({ member_id: 'tmp-sch-a', list: ['tmp-inv-b', 'other'], note: 'contains tmp-sch-a text' }, map)).toEqual({
      member_id: 'srv-a',
      list: ['srv-b', 'other'],
      note: 'contains tmp-sch-a text',
    });
    const op = {
      id: 'op-1', ctx: 'u:s', createdAt: 'now', method: 'POST', kind: 'trade.create',
      path: '/investments/tmp-inv-b/trades', body: { note: 'tmp-inv-b' }, refresh: ['/investments/tmp-inv-b/trades'],
      status: 'queued' as const, attempts: 0,
    };
    const next = remapOp(op, map);
    expect(next.path).toBe('/investments/srv-b/trades');
    expect(next.body).toEqual({ note: 'srv-b' });
    expect(next.refresh).toEqual(['/investments/srv-b/trades']);
    expect(op.path).toBe('/investments/tmp-inv-b/trades');
    expect(hasTempRef(op, 'tmp-inv-b')).toBe(true);
    expect(hasTempRef(op, 'tmp-other')).toBe(false);
  });

  it('extracts the created id from every v3 create response shape', () => {
    expect(extractCreatedId({ ok: true, item: { id: 'a' } })).toBe('a');
    expect(extractCreatedId({ ok: true, investment: { id: 'b' }, trade: { id: 'c' } })).toBe('b');
    expect(extractCreatedId({ ok: true, trade: { id: 'c' } })).toBe('c');
    expect(extractCreatedId({ id: 'd' })).toBe('d');
    expect(extractCreatedId({ ok: true, item: null })).toBeUndefined();
    expect(extractCreatedId(null)).toBeUndefined();
  });

  it('classifies flush errors and grows backoff up to a cap', () => {
    expect(classifyStatus(401)).toBe('auth');
    for (const s of [0, undefined, 500, 502, 503, 408, 429]) expect(classifyStatus(s as number)).toBe('transient');
    for (const s of [400, 403, 404, 409, 410, 422, 423]) expect(classifyStatus(s)).toBe('failed');
    expect(backoffMs(1)).toBe(1000);
    expect(backoffMs(2)).toBe(2000);
    expect(backoffMs(5)).toBeGreaterThan(backoffMs(4));
    expect(backoffMs(30)).toBe(300000);
  });

  it('matches cached resource prefixes at path boundaries', () => {
    expect(matchesPrefix('/schedule', '/schedule')).toBe(true);
    expect(matchesPrefix('/schedule/1', '/schedule')).toBe(true);
    expect(matchesPrefix('/investments/1/trades', '/investments')).toBe(true);
    expect(matchesPrefix('/business/pnl?from=a', '/business/pnl')).toBe(true);
    expect(matchesPrefix('/schedule', '/sched')).toBe(false);
    expect(matchesPrefix('/investments', '/assets')).toBe(false);
  });

  it('keys caches per user+space and keeps query variants apart', () => {
    const a = cacheKeyFor('user-a:space-a', '/assets');
    const b = cacheKeyFor('user-a:space-b', '/assets');
    const c = cacheKeyFor('neli:space-a', '/assets');
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).toBe(cacheKeyFor('user-a:space-a', '/assets'));
    expect(cacheKeyFor('user-a:space-a', '/business/pnl?from=2026-01-01')).not.toBe(cacheKeyFor('user-a:space-a', '/business/pnl?from=2026-02-01'));
  });
});

describe('optimistic list helpers and couple modules', () => {
  it('upserts, finds and removes list items while preserving extra fields', () => {
    const raw = { threshold: 10, items: [{ id: '1', name: 'a' }, { id: '2', name: 'b' }] };
    expect(listItems(null)).toEqual([]);
    const added = upsertListItem(raw, { id: '3', name: 'c' });
    expect(added.threshold).toBe(10);
    expect(added.items.map((x: any) => x.id)).toEqual(['3', '1', '2']);
    const replaced = upsertListItem(added, { id: '1', name: 'A' });
    expect(findListItem(replaced, '1')).toEqual({ id: '1', name: 'A' });
    expect(removeListItem(replaced, '2').items.map((x: any) => x.id)).toEqual(['3', '1']);
  });

  it('builds schedule, journal, info and simulation items for create/update', () => {
    const sch = optimisticScheduleItem('tmp-s', { title: 'Rapat', date: '2026-12-20', estimated_amount: 50000, note: 'n' }, undefined, '2026-12-19T00:00:00Z');
    expect(sch).toMatchObject({ id: 'tmp-s', title: 'Rapat', date: '2026-12-20', estimated_amount: 50000, created_at: '2026-12-19T00:00:00Z' });
    const upd = optimisticScheduleItem('tmp-s', { title: 'Rapat 2' }, sch, '2026-12-19T01:00:00Z');
    expect(upd.title).toBe('Rapat 2');
    expect(upd.created_at).toBe('2026-12-19T00:00:00Z');
    expect(upd.date).toBe('2026-12-20');

    const journal = optimisticJournalItem('tmp-j', { title: 'Hari ini', body: 'Isi', visibility: 'private' }, { memberId: 'm1', now: '2026-12-19T00:00:00Z' });
    expect(journal).toMatchObject({ author_member_id: 'm1', visibility: 'private', body: 'Isi' });
    const journalUpd = optimisticJournalItem('tmp-j', { title: 'Baru' }, { memberId: 'm2', prev: journal, now: '2026-12-19T02:00:00Z' });
    expect(journalUpd.author_member_id).toBe('m1');
    expect(journalUpd.title).toBe('Baru');
    expect(journalUpd.body).toBe('Isi');

    const info = optimisticInfoItem('tmp-i', { title: 'WiFi', category: '', content: 'pw', contact: '0812' }, { memberId: 'm1' });
    expect(info.owner_member_id).toBe('m1');
    expect(info.category).toBe('catatan');

    const sim = optimisticSimulationItem('tmp-sim', { title: 'Beli', months: 12, option_a_label: 'A', option_a_upfront: 100, option_a_monthly: 10, option_b_label: 'B', option_b_upfront: 0, option_b_monthly: 30 });
    expect(sim.option_a_total).toBe(220);
    expect(sim.option_b_total).toBe(360);
    expect(sim.cheaper).toBe('a');
    expect(sim.saving).toBe(140);
    expect(simComputed(0, 10, 10, 10, 10).cheaper).toBe('tie');
  });

  it('updates approvals and review flags optimistically', () => {
    const approvals = { items: [{ id: 't1', approval_status: 'pending' }, { id: 't2', approval_status: 'pending' }] };
    expect(optimisticApprovalRemove(approvals, 't1').items.map((x: any) => x.id)).toEqual(['t2']);
    const rejected = optimisticApprovalReject(approvals, 't1', 'Salah catat', '2026-12-19T00:00:00Z');
    expect(rejected.items[0]).toMatchObject({ approval_status: 'rejected', rejection_reason: 'Salah catat', approved_at: '2026-12-19T00:00:00Z' });
    expect(rejected.items[1].approval_status).toBe('pending');
    const review = { threshold: 1000, items: [{ id: 'a', appreciated: false }, { id: 'b', appreciated: false }] };
    expect(optimisticReviewSeen(review, 'a')).toEqual({ threshold: 1000, items: [{ id: 'b', appreciated: false }] });
    expect(optimisticReviewAppreciated(review, 'b').items[1].appreciated).toBe(true);
  });

  it('updates space settings, member roles and invites', () => {
    const detail = { space: { id: 'sp', name: 'Usaha', mode: 'business' }, members: [{ id: 'm1', role: 'manager' }, { id: 'm2', role: 'admin' }], invites: [{ id: 'inv1', code: '123456', role: 'member' }] };
    expect(optimisticSpaceUpdate(detail, 'sp', { name: 'Usaha Baru', approval_required: true }).space).toMatchObject({ id: 'sp', name: 'Usaha Baru', approval_required: true });
    expect(optimisticMemberRole(detail, 'm1', 'admin').members[0].role).toBe('admin');
    expect(optimisticMemberRemove(detail, 'm2').members.map((m: any) => m.id)).toEqual(['m1']);
    expect(optimisticInviteRevoke(detail, 'inv1', '2026-12-19T00:00:00Z').invites[0].revoked_at).toBe('2026-12-19T00:00:00Z');
    expect(optimisticSpaceUpdate(null, 'sp', { name: 'Baru' }).space).toMatchObject({ id: 'sp', name: 'Baru' });
  });

  it('links/unlinks the Prive wallet and records transfers optimistically', () => {
    const prive = { enabled: false, account_id: null, account: null, personal_accounts: [{ id: 'a1', name: 'BCA', kind: 'bank', currency: 'IDR' }], history: [{ id: 'old', kind: 'expense', amount: 1 }] };
    const linked = optimisticPriveAccount(prive, 'a1');
    expect(linked).toMatchObject({ enabled: true, account_id: 'a1', account: { id: 'a1', name: 'BCA', kind: 'bank', currency: 'IDR' } });
    const unlinked = optimisticPriveAccount(linked, null);
    expect(unlinked).toMatchObject({ enabled: false, account_id: null, account: null });
    expect(unlinked.personal_accounts).toHaveLength(1);
    const deposit = optimisticPriveTransfer(linked, { direction: 'deposit', account_id: 'biz', amount: 5000, date: '2026-12-19', note: 'setor' }, 'tmp-p', '2026-12-19T01:00:00Z');
    expect(deposit.history[0]).toMatchObject({ id: 'tmp-p', kind: 'expense', amount: 5000, date: '2026-12-19', note: 'setor' });
    expect(deposit.history[1].id).toBe('old');
    const withdraw = optimisticPriveTransfer(linked, { direction: 'withdraw', account_id: 'biz', amount: 2000, date: '2026-12-19' }, 'tmp-q');
    expect(withdraw.history[0].kind).toBe('income');
  });
});

describe('optimistic wealth transforms', () => {
  it('creates, updates and deletes fixed assets with a recomputed summary', () => {
    const a1 = optimisticAsset('tmp-a1', { name: 'Laptop', category: 'elektronik', purchase_value: 1000, purchase_date: '2026-01-01', depreciation_method: 'none', depreciation_rate: 0, useful_life_months: null, ownership_share: 50, current_value: null, note: '' });
    expect(a1).toMatchObject({ id: 'tmp-a1', name: 'Laptop', purchase_value: 1000, value: 1000, family_value: 500 });
    const raw1 = optimisticAssetsUpsert(null, a1);
    expect(raw1.summary).toEqual({ count: 1, purchase_total: 1000, current_total: 1000, family_total: 500 });
    const a2 = optimisticAsset('tmp-a2', { name: 'Motor', purchase_value: 2000, purchase_date: '2026-02-01', ownership_share: 100, current_value: 1500 }, undefined);
    const raw2 = optimisticAssetsUpsert(raw1, a2);
    expect(raw2.items.map((x: any) => x.id)).toEqual(['tmp-a2', 'tmp-a1']);
    expect(raw2.summary).toEqual({ count: 2, purchase_total: 3000, current_total: 2500, family_total: 2000 });
    const updated = optimisticAsset('tmp-a1', { current_value: 800 }, findListItem(raw2, 'tmp-a1'));
    expect(updated).toMatchObject({ value: 800, family_value: 400, purchase_value: 1000, name: 'Laptop' });
    expect(assetSummary([updated, a2]).family_total).toBe(1900);
    const deleted = optimisticAssetsDelete(raw2, 'tmp-a1');
    expect(deleted.items.map((x: any) => x.id)).toEqual(['tmp-a2']);
    expect(deleted.summary.count).toBe(1);
  });

  it('creates investments with derived market value, summary and later trades', () => {
    const inv = optimisticInvestment('tmp-i1', { type: 'stock', symbol: 'BBCA', name: 'Bank BCA', unit: 'lembar', price_source: 'manual', quantity: 10, avg_cost: 1000, current_price: null, target_pct: 60, account_id: 'a1', note: '' });
    expect(inv).toMatchObject({ id: 'tmp-i1', quantity: 10, avg_cost: 1000, current_price: 1000, market_value: 10000, cost_basis: 10000, unrealized: 0, trades_count: 1 });
    const raw1 = optimisticInvestmentsUpsert(null, inv);
    expect(raw1.summary).toMatchObject({ market_value: 10000, cost_basis: 10000, unrealized: 0, monthly_dividends: 0, total_dividends: 0 });
    expect(raw1.summary.by_type.stock).toEqual({ pct: 100, value: 10000 });
    expect(raw1.targets).toEqual({});
    const buy = optimisticTradeItem('tmp-t1', 'tmp-i1', { kind: 'buy', date: '2026-06-01', quantity: 5, price: 2000, note: '' }, '2026-06-01T00:00:00Z');
    expect(buy).toMatchObject({ amount: 10000, quantity: 5, price: 2000 });
    const afterBuy = optimisticTradeOnInvestments(raw1, 'tmp-i1', { kind: 'buy', date: '2026-06-01', quantity: 5, price: 2000 }, buy, '2026-06-01');
    const inv2 = findListItem(afterBuy, 'tmp-i1')!;
    expect(inv2.quantity).toBe(15);
    expect(inv2.avg_cost).toBeCloseTo(1333.33333333, 6);
    expect(inv2.trades_count).toBe(2);
    expect(afterBuy.summary.market_value).toBe(20000);
    expect(afterBuy.summary.cost_basis).toBe(20000);
    const sell = optimisticTradeItem('tmp-t2', 'tmp-i1', { kind: 'sell', date: '2026-06-02', quantity: 5, price: 1500 }, '2026-06-02T00:00:00Z');
    const afterSell = optimisticTradeOnInvestments(afterBuy, 'tmp-i1', { kind: 'sell', date: '2026-06-02', quantity: 5, price: 1500 }, sell, '2026-06-02');
    expect(findListItem(afterSell, 'tmp-i1')!.quantity).toBe(10);
    expect(findListItem(afterSell, 'tmp-i1')!.avg_cost).toBeCloseTo(1333.33333333, 6);
    const div = optimisticTradeItem('tmp-t3', 'tmp-i1', { kind: 'dividend', date: '2026-06-10', amount: 500 }, '2026-06-10T00:00:00Z');
    const afterDiv = optimisticTradeOnInvestments(afterSell, 'tmp-i1', { kind: 'dividend', date: '2026-06-10', amount: 500 }, div, '2026-06-10');
    expect(afterDiv.summary.total_dividends).toBe(500);
    expect(afterDiv.summary.monthly_dividends).toBe(500);
    const oldDiv = optimisticTradeOnInvestments(afterSell, 'tmp-i1', { kind: 'dividend', date: '2026-01-10', amount: 300 }, div, '2026-06-10');
    expect(oldDiv.summary.monthly_dividends).toBe(0);
    expect(oldDiv.summary.total_dividends).toBe(300);
    const trades = optimisticTradesUpsert({ items: [{ id: 'old' }] }, buy);
    expect(trades.items.map((x: any) => x.id)).toEqual(['tmp-t1', 'old']);
    expect(optimisticTradesUpsert(trades, { ...buy, note: 'edited' }).items[0].note).toBe('edited');
  });

  it('patches investments, deletes them, updates targets and builds DCA plans', () => {
    const inv = optimisticInvestment('i1', { type: 'gold', symbol: 'XAU', name: 'Emas', quantity: 2, avg_cost: 500000, current_price: 600000, target_pct: 20, account_id: null, note: '' });
    const raw = optimisticInvestmentsUpsert(null, inv);
    const patched = optimisticInvestment('i1', { name: 'Emas Antam', target_pct: 30, current_price: 650000 }, inv);
    expect(patched).toMatchObject({ name: 'Emas Antam', target_pct: 30, market_value: 1300000, unrealized: 300000 });
    const withTwo = optimisticInvestmentsUpsert(raw, optimisticInvestment('i2', { type: 'stock', symbol: 'BBCA', name: 'BCA', quantity: 10, avg_cost: 1000, current_price: 1000, target_pct: 40, account_id: null, note: '' }));
    expect(withTwo.summary.market_value).toBe(600000 * 2 + 10000);
    expect(withTwo.summary.by_type.stock.pct).toBeLessThan(1);
    const targeted = optimisticInvestmentTargets(withTwo, { stock: 50, gold: 25 });
    expect(targeted.targets).toEqual({ stock: 50, gold: 25 });
    expect(targeted.items).toHaveLength(2);
    const deleted = optimisticInvestmentsDelete(targeted, 'i2');
    expect(deleted.items.map((x: any) => x.id)).toEqual(['i1']);
    expect(deleted.summary.market_value).toBe(1200000);
    expect(investSummary([])).toMatchObject({ market_value: 0, cost_basis: 0, by_type: {} });

    const dca = optimisticDcaItem('tmp-d', { name: 'DCA Bulanan', amount: 100000, frequency: 'monthly', day_of_month: 5, weekday: null, investment_id: 'i1', active: true, note: '' }, undefined, { items: [{ id: 'i1', name: 'Emas', symbol: 'XAU' }] });
    expect(dca).toMatchObject({ id: 'tmp-d', investment_name: 'Emas', investment_symbol: 'XAU', active: true, day_of_month: 5 });
    const paused = optimisticDcaItem('tmp-d', { active: false }, dca, { items: [{ id: 'i1', name: 'Emas', symbol: 'XAU' }] });
    expect(paused).toMatchObject({ active: false, name: 'DCA Bulanan', amount: 100000, investment_name: 'Emas' });
    const detached = optimisticDcaItem('tmp-d', { investment_id: null }, paused, { items: [{ id: 'i1', name: 'Emas', symbol: 'XAU' }] });
    expect(detached.investment_id).toBeNull();
    expect(detached.investment_name).toBeNull();
  });
});
