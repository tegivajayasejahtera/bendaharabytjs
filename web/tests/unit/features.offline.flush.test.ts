import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '$lib/api/client';
import { makeOfflineCtx, setOfflineContextForTests } from '$lib/features/v3-offline/context';
import {
  discardOp, flushOutbox, getOfflineSnapshot, manualRetry, purgeAllOfflineData, refreshOfflineStatus,
  resetOfflineForTests, retryOp, simulateReloadForTests, startOfflineSync,
} from '$lib/features/v3-offline/engine';
import { getOfflineStore } from '$lib/features/v3-offline/store';
import * as modes from '$lib/features/v3-modes/api';
import * as wealth from '$lib/features/v3-wealth/api';

type Req = { method: string; url: string; body: any };
let requests: Req[] = [];
let handler: (req: Req) => Response | Promise<Response>;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function setOnline(online: boolean): void {
  vi.stubGlobal('navigator', { onLine: online });
}

function installFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init: RequestInit = {}) => {
    const url = String(input);
    const method = String(init.method ?? 'GET').toUpperCase();
    let body: any = undefined;
    if (typeof init.body === 'string') {
      try { body = JSON.parse(init.body); } catch { body = init.body; }
    }
    const req: Req = { method, url, body };
    requests.push(req);
    return handler(req);
  }));
}

function pathOf(url: string): string {
  const i = url.indexOf('/api/');
  return i >= 0 ? url.slice(i) : url;
}

beforeEach(async () => {
  requests = [];
  await resetOfflineForTests();
  setOfflineContextForTests(makeOfflineCtx('user-a', 'space-a', 'member-1'));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetOfflineForTests();
});

describe('offline create + online flush', () => {
  it('queues a schedule create and a temp-id update across reload, then flushes FIFO with remap + refresh', async () => {
    let schedule: any[] = [
      { id: 'srv-0', title: 'Existing', date: '2026-12-01', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' },
    ];
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') {
        const item = { id: 'srv-1', ...req.body, created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z' };
        schedule = [...schedule, item];
        return json({ ok: true, item }, 201);
      }
      if (path === '/api/schedule/srv-1' && req.method === 'PATCH') {
        schedule = schedule.map((x) => (x.id === 'srv-1' ? { ...x, ...req.body } : x));
        return json({ ok: true, item: schedule.find((x) => x.id === 'srv-1') });
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    expect(await modes.getSchedule()).toHaveLength(1);

    setOnline(false);
    const created = await modes.createSchedule({
      title: 'Offline plan', date: '2026-12-20', start_time: '09:00', end_time: null, member_id: null, estimated_amount: 25000, note: 'n',
    });
    expect(created.id).toMatch(/^tmp-schedule-/);
    expect(created.title).toBe('Offline plan');
    expect(created.estimated_amount).toBe(25000);
    expect(requests.filter((r) => r.method !== 'GET')).toHaveLength(0);

    const offlineList = await modes.getSchedule();
    expect(offlineList.map((x) => x.id)).toContain(created.id);
    expect(offlineList).toHaveLength(2);

    // Simulated reload: in-memory id maps/timers reset, IDB cache + outbox persist.
    simulateReloadForTests();
    const afterReload = await modes.getSchedule();
    expect(afterReload.map((x) => x.id)).toContain(created.id);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ online: false, pending: 1, failed: 0 });

    const updated = await modes.updateSchedule(created.id, { title: 'Offline updated' });
    expect(updated.id).toBe(created.id);
    expect(updated.title).toBe('Offline updated');
    expect((await modes.getSchedule()).find((x) => x.id === created.id)?.title).toBe('Offline updated');
    await refreshOfflineStatus();
    expect(getOfflineSnapshot().pending).toBe(2);

    setOnline(true);
    const result = await flushOutbox();
    expect(result).toMatchObject({ processed: 2, failed: 0, remaining: 0, pausedAuth: false });

    const writes = requests.filter((r) => r.method !== 'GET');
    expect(writes.map((r) => r.method)).toEqual(['POST', 'PATCH']);
    expect(pathOf(writes[0].url)).toBe('/api/schedule');
    expect(writes[0].body.title).toBe('Offline plan');
    expect(pathOf(writes[1].url)).toBe('/api/schedule/srv-1');
    expect(writes[1].url).not.toContain('tmp-');
    expect(writes[1].body.title).toBe('Offline updated');

    const finalList = await modes.getSchedule();
    expect(finalList.map((x) => x.id)).toContain('srv-1');
    expect(finalList.every((x) => !x.id.startsWith('tmp-'))).toBe(true);
    expect(finalList.find((x) => x.id === 'srv-1')?.title).toBe('Offline updated');
    expect(schedule.find((x) => x.id === 'srv-1')?.title).toBe('Offline updated');
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 0, failed: 0, authPaused: false });

    // Cache stays clean after the flush as well.
    setOnline(false);
    const cached = await modes.getSchedule();
    expect(cached.every((x) => !x.id.startsWith('tmp-'))).toBe(true);
    expect(cached.find((x) => x.id === 'srv-1')?.title).toBe('Offline updated');
  });

  it('remaps a temp investment id in a queued trade path and cache key', async () => {
    let investments: any[] = [];
    const trades = new Map<string, any[]>();
    const summarize = () => {
      const market = investments.reduce((s, i) => s + i.market_value, 0);
      const cost = investments.reduce((s, i) => s + i.cost_basis, 0);
      return { market_value: market, cost_basis: cost, unrealized: market - cost, by_type: {}, monthly_dividends: 0, total_dividends: 0 };
    };
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/investments' && req.method === 'GET') return json({ items: investments, summary: summarize(), targets: {} });
      if (path === '/api/investments' && req.method === 'POST') {
        const b = req.body;
        const market = Math.round(b.quantity * (b.current_price ?? b.avg_cost));
        const cost = Math.round(b.quantity * b.avg_cost);
        const item = {
          id: 'inv-srv-1', type: b.type, symbol: b.symbol, name: b.name, unit: b.unit, price_source: b.price_source,
          quantity: b.quantity, avg_cost: b.avg_cost, current_price: b.current_price ?? b.avg_cost, target_pct: b.target_pct ?? null,
          account_id: b.account_id ?? null, note: b.note ?? '', market_value: market, cost_basis: cost, unrealized: market - cost,
          unrealized_pct: 0, trades_count: 1, created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z',
        };
        investments = [...investments, item];
        trades.set(item.id, [{ id: 'trade-0', investment_id: item.id, kind: 'buy', date: b.buy_date, quantity: b.quantity, price: b.avg_cost, amount: cost, note: 'Pembelian awal' }]);
        return json({ ok: true, investment: item }, 201);
      }
      const mTrade = path.match(/^\/api\/investments\/([^/]+)\/trades$/);
      if (mTrade && req.method === 'GET') return json({ items: trades.get(decodeURIComponent(mTrade[1])) ?? [] });
      if (mTrade && req.method === 'POST') {
        const id = decodeURIComponent(mTrade[1]);
        const inv = investments.find((x) => x.id === id);
        const b = req.body;
        const trade = { id: 'trade-1', investment_id: id, kind: b.kind, date: b.date, quantity: b.quantity ?? 0, price: b.price ?? 0, amount: Math.round((b.quantity ?? 0) * (b.price ?? 0)), note: b.note ?? '' };
        trades.set(id, [trade, ...(trades.get(id) ?? [])]);
        const newQty = inv.quantity + b.quantity;
        const newAvg = (inv.quantity * inv.avg_cost + b.quantity * b.price) / newQty;
        const market = Math.round(newQty * newAvg);
        const cost = Math.round(newQty * newAvg);
        const updated = { ...inv, quantity: newQty, avg_cost: newAvg, trades_count: 2, market_value: market, cost_basis: cost, unrealized: 0 };
        investments = investments.map((x) => (x.id === id ? updated : x));
        return json({ ok: true, investment: updated, trade }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    expect((await wealth.getInvestments()).items).toHaveLength(0);

    setOnline(false);
    const createdInv = await wealth.createInvestment({
      type: 'stock', symbol: 'BBCA', name: 'Bank BCA', unit: 'lembar', price_source: 'manual',
      quantity: 1, avg_cost: 1000, buy_date: '2026-12-01', current_price: null, target_pct: null, account_id: null, note: '',
    });
    const inv = createdInv.investment;
    expect(inv.id).toMatch(/^tmp-investment-/);
    expect(inv.market_value).toBe(1000);
    expect((await wealth.getTrades(inv.id)).items).toHaveLength(1);

    const tradeRes = await wealth.createTrade(inv.id, { kind: 'buy', date: '2026-12-19', quantity: 2, price: 1500, note: 'tambah' });
    expect(tradeRes.trade.amount).toBe(3000);
    expect(tradeRes.investment.quantity).toBe(3);
    expect((await wealth.getInvestments()).items[0].quantity).toBe(3);
    expect((await wealth.getTrades(inv.id)).items).toHaveLength(2);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot().pending).toBe(2);

    setOnline(true);
    const result = await flushOutbox();
    expect(result).toMatchObject({ processed: 2, failed: 0, remaining: 0 });
    const writes = requests.filter((r) => r.method === 'POST');
    expect(writes.map((r) => pathOf(r.url))).toEqual(['/api/investments', '/api/investments/inv-srv-1/trades']);
    expect(writes.every((r) => !r.url.includes('tmp-'))).toBe(true);

    const finalInv = await wealth.getInvestments();
    expect(finalInv.items).toHaveLength(1);
    expect(finalInv.items[0].id).toBe('inv-srv-1');
    expect(finalInv.items[0].quantity).toBe(3);
    expect((await wealth.getTrades('inv-srv-1')).items).toHaveLength(2);
    setOnline(false);
    expect((await wealth.getInvestments()).items[0].id).toBe('inv-srv-1');
    expect((await wealth.getTrades('inv-srv-1')).items).toHaveLength(2);
  });
});

describe('flush error handling', () => {
  it('retries 5xx with backoff, keeps the op queued and succeeds on manual retry', async () => {
    let schedule: any[] = [];
    let failPost = true;
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') {
        if (failPost) return json({ error: 'Server sibuk' }, 500);
        const item = { id: 'srv-ok', ...req.body };
        schedule = [item];
        return json({ ok: true, item }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    await modes.getSchedule();
    setOnline(false);
    const created = await modes.createSchedule({ title: 'Server down', date: '2026-12-20', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    setOnline(true);
    const first = await flushOutbox();
    expect(first).toMatchObject({ processed: 0, failed: 0, remaining: 1, pausedAuth: false });
    const store = await getOfflineStore();
    let ops = await store.listOutbox('user-a:space-a');
    expect(ops).toHaveLength(1);
    expect(ops[0].status).toBe('queued');
    expect(ops[0].attempts).toBe(1);
    expect(ops[0].nextAttemptAt ?? 0).toBeGreaterThan(Date.now());
    expect(ops[0].lastError?.status).toBe(500);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 1, failed: 0 });

    // A second automatic attempt before the backoff window is a no-op.
    const requestCount = requests.length;
    const second = await flushOutbox();
    expect(second.processed).toBe(0);
    expect(requests.length).toBe(requestCount);

    failPost = false;
    const third = await manualRetry();
    expect(third).toMatchObject({ processed: 1, failed: 0, remaining: 0 });
    ops = await store.listOutbox('user-a:space-a');
    expect(ops).toHaveLength(0);
    expect(schedule[0].id).toBe('srv-ok');
    const finalList = await modes.getSchedule();
    expect(finalList.map((x) => x.id)).toContain('srv-ok');
    expect(finalList.every((x) => !x.id.startsWith('tmp-'))).toBe(true);
    expect(created.id.startsWith('tmp-')).toBe(true);
  });

  it('marks 4xx as failed, blocks later FIFO ops, then lets the user discard or retry', async () => {
    let schedule: any[] = [];
    let rejectFirst = true;
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') {
        if (rejectFirst && req.body.title === 'Bad') return json({ error: 'Judul wajib diisi.', code: 'bad_request' }, 400);
        const item = { id: 'srv-' + req.body.title.toLowerCase(), ...req.body };
        schedule = [...schedule, item];
        return json({ ok: true, item }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    await modes.getSchedule();
    setOnline(false);
    const bad = await modes.createSchedule({ title: 'Bad', date: '2026-12-20', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    const good = await modes.createSchedule({ title: 'Good', date: '2026-12-21', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    setOnline(true);
    const first = await flushOutbox();
    expect(first).toMatchObject({ processed: 0, failed: 1, remaining: 2 });
    const writes = requests.filter((r) => r.method === 'POST');
    expect(writes).toHaveLength(1);
    const store = await getOfflineStore();
    let ops = await store.listOutbox('user-a:space-a');
    expect(ops.map((o) => o.status)).toEqual(['failed', 'queued']);
    expect(ops[0].lastError).toMatchObject({ status: 400, code: 'bad_request', message: 'Judul wajib diisi.' });
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 1, failed: 1 });
    expect(getOfflineSnapshot().failedOps[0].kind).toBe('schedule.create');

    // While the failed head stays queued, even a manual retry fails again without processing Good.
    rejectFirst = false;
    await retryOp(ops[0].seq!);
    // Now Bad succeeds on retry and Good follows in FIFO order.
    ops = await store.listOutbox('user-a:space-a');
    expect(ops).toHaveLength(0);
    const finalList = await modes.getSchedule();
    expect(finalList.map((x) => x.id).sort()).toEqual(['srv-bad', 'srv-good']);
    expect(finalList.every((x) => !x.id.startsWith('tmp-'))).toBe(true);
    expect(good.id.startsWith('tmp-')).toBe(true);
    expect(bad.id.startsWith('tmp-')).toBe(true);
  });

  it('removes failed ops and their dependent temp ops on discard, and refreshes the cache', async () => {
    let schedule: any[] = [{ id: 'srv-0', title: 'Existing', date: '2026-12-01', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' }];
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') return json({ error: 'Data tidak valid', code: 'bad_request' }, 422);
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    await modes.getSchedule();
    setOnline(false);
    const bad = await modes.createSchedule({ title: 'Bad', date: '2026-12-20', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    await modes.updateSchedule(bad.id, { title: 'Bad edited' });
    expect((await modes.getSchedule()).map((x) => x.title)).toEqual(['Bad edited', 'Existing']);
    setOnline(true);
    const first = await flushOutbox();
    expect(first).toMatchObject({ processed: 0, failed: 1, remaining: 2 });
    const store = await getOfflineStore();
    const ops = await store.listOutbox('user-a:space-a');
    expect(ops).toHaveLength(2);

    await discardOp(ops[0].seq!);
    expect(await store.listOutbox('user-a:space-a')).toHaveLength(0);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 0, failed: 0 });
    const listAfterDiscard = await modes.getSchedule();
    expect(listAfterDiscard.map((x) => x.id)).toEqual(['srv-0']);
    expect(listAfterDiscard.every((x) => !x.title.startsWith('Bad'))).toBe(true);
  });

  it('pauses the whole queue on 401 until a manual retry after re-auth', async () => {
    let schedule: any[] = [];
    let unauthorized = true;
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') {
        if (unauthorized) return json({ error: 'Sesi berakhir.', code: 'unauthorized' }, 401);
        const item = { id: 'srv-auth', ...req.body };
        schedule = [item];
        return json({ ok: true, item }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    await modes.getSchedule();
    setOnline(false);
    await modes.createSchedule({ title: 'After login', date: '2026-12-20', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    setOnline(true);
    const first = await flushOutbox();
    expect(first).toMatchObject({ processed: 0, failed: 0, remaining: 1, pausedAuth: true });
    const store = await getOfflineStore();
    let ops = await store.listOutbox('user-a:space-a');
    expect(ops[0].status).toBe('queued');
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 1, failed: 0, authPaused: true });

    const postsBefore = requests.filter((r) => r.method === 'POST').length;
    const second = await flushOutbox();
    expect(second).toMatchObject({ processed: 0, pausedAuth: true });
    expect(requests.filter((r) => r.method === 'POST').length).toBe(postsBefore);

    unauthorized = false;
    const third = await manualRetry();
    expect(third).toMatchObject({ processed: 1, failed: 0, remaining: 0, pausedAuth: false });
    ops = await store.listOutbox('user-a:space-a');
    expect(ops).toHaveLength(0);
    expect((await modes.getSchedule()).map((x) => x.id)).toContain('srv-auth');
  });
});

describe('cache isolation, online-only operations and purge', () => {
  it('keeps per-space caches apart, caches online mutations, and purges everything', async () => {
    let viaNetwork = 0;
    handler = (req) => {
      const path = pathOf(req.url);
      if (req.method === 'GET') viaNetwork += 1;
      if (path === '/api/schedule' && req.method === 'GET') {
        const list = req.url.includes('X') ? [] : [];
        return json({ items: list });
      }
      if (path === '/api/schedule' && req.method === 'POST') {
        return json({ ok: true, item: { id: 'srv-direct', ...req.body } }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    // Warm A then B with distinct data using a per-space GET response.
    handler = (req) => {
      const path = pathOf(req.url);
      if (req.method === 'GET') viaNetwork += 1;
      if (path === '/api/schedule' && req.method === 'GET') {
        return json({ items: [{ id: 'srv-0', title: 'title:' + JSON.stringify(req.body ?? null), date: '2026-12-01' }] });
      }
      if (path === '/api/schedule' && req.method === 'POST') {
        return json({ ok: true, item: { id: 'srv-direct', title: req.body.title, date: req.body.date } }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    // handler is synchronous; use a stateful title source for space isolation.
    let currentTitle = 'A-only';
    handler = (req) => {
      const path = pathOf(req.url);
      if (req.method === 'GET') viaNetwork += 1;
      if (path === '/api/schedule' && req.method === 'GET') {
        return json({ items: [{ id: 'srv-0', title: currentTitle, date: '2026-12-01' }] });
      }
      if (path === '/api/schedule' && req.method === 'POST') {
        return json({ ok: true, item: { id: 'srv-direct', title: req.body.title, date: req.body.date } }, 201);
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-a', 'member-1'));
    expect((await modes.getSchedule())[0].title).toBe('A-only');
    currentTitle = 'B-only';
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-b', 'member-2'));
    expect((await modes.getSchedule())[0].title).toBe('B-only');
    setOnline(false);
    const callsBefore = viaNetwork;
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-a', 'member-1'));
    expect((await modes.getSchedule())[0].title).toBe('A-only');
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-b', 'member-2'));
    expect((await modes.getSchedule())[0].title).toBe('B-only');
    setOfflineContextForTests(makeOfflineCtx('neli', 'space-a', 'member-9'));
    await expect(modes.getSchedule()).rejects.toMatchObject({ status: 0, code: 'offline_no_cache' });
    expect(viaNetwork).toBe(callsBefore);

    // Online direct mutation updates the existing cache entry without a follow-up GET.
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-a', 'member-1'));
    setOnline(true);
    const direct = await modes.createSchedule({ title: 'Direct', date: '2026-12-22', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    expect(direct.id).toBe('srv-direct');
    const store = await getOfflineStore();
    const cachedEntry = await store.getCache('user-a:space-a', '/schedule');
    expect(typeof cachedEntry?.updatedAt).toBe('string');
    await refreshOfflineStatus();
    expect(typeof getOfflineSnapshot().lastCacheAt).toBe('string');
    setOnline(false);
    const cachedDirect = await modes.getSchedule();
    expect(cachedDirect.map((x) => x.id)).toContain('srv-direct');
    expect(cachedDirect).toHaveLength(2);

    // Create an offline op, then purge: cache + outbox both disappear (logout / unauthenticated).
    const temp = await modes.createSchedule({ title: 'Queued', date: '2026-12-23', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    expect(temp.id.startsWith('tmp-')).toBe(true);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot().pending).toBe(1);
    await purgeAllOfflineData('logout');
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 0, failed: 0 });
    await expect(modes.getSchedule()).rejects.toMatchObject({ status: 0, code: 'offline_no_cache' });
    setOfflineContextForTests(makeOfflineCtx('user-a', 'space-b', 'member-2'));
    await expect(modes.getSchedule()).rejects.toMatchObject({ status: 0, code: 'offline_no_cache' });
    expect(await (await getOfflineStore()).listOutbox('user-a:space-a')).toHaveLength(0);
  });

  it('returns the server item for an online update even when only a related cache entry exists', async () => {
    let serverAsset = { id: 'a1', name: 'Original', category: 'lainnya', purchase_value: 1000, purchase_date: '2026-01-01', current_value: null, depreciation_method: 'none', depreciation_rate: 0, useful_life_months: null, ownership_share: 100, elapsed_months: 0, elapsed_years: 0, value: 1000, family_value: 1000, note: '' };
    let investmentCacheWarmed = false;
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/assets' && req.method === 'GET') return json({ items: [serverAsset], summary: { count: 1, purchase_total: 1000, current_total: 1000, family_total: 1000 } });
      if (path === '/api/assets/a1' && req.method === 'PATCH') {
        serverAsset = { ...serverAsset, ...req.body, name: 'Server canonical' };
        return json({ ok: true, item: serverAsset });
      }
      if (path === '/api/investments' && req.method === 'GET') { investmentCacheWarmed = true; return json({ items: [], summary: { market_value: 0, cost_basis: 0, unrealized: 0, by_type: {}, monthly_dividends: 0, total_dividends: 0 }, targets: {} }); }
      if (path.startsWith('/api/investments/') && path.endsWith('/trades') && req.method === 'GET') return json({ items: [] });
      if (path === '/api/investments/i1' && req.method === 'PATCH') {
        const item = { id: 'i1', type: 'stock', symbol: 'BBCA', name: 'Server investment', unit: 'lembar', price_source: 'manual', quantity: 1, avg_cost: 100, current_price: 100, target_pct: null, account_id: null, note: '', market_value: 100, cost_basis: 100, unrealized: 0, unrealized_pct: 0, trades_count: 0 };
        return json({ ok: true, investment: item });
      }
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    await wealth.getAssets();
    const updated = await wealth.updateAsset('a1', { name: 'Draft name', purchase_value: 1000, purchase_date: '2026-01-01', category: 'lainnya', depreciation_method: 'none', depreciation_rate: 0, useful_life_months: null, ownership_share: 100, current_value: null, note: '' });
    expect(updated.ok).toBe(true);
    expect(updated.item.name).toBe('Server canonical');
    setOnline(false);
    const cached = await wealth.getAssets();
    expect(cached.items[0].name).toBe('Server canonical');

    // Cache only the trades path, then call an online PATCH on the investment list: the
    // optimistic callback must still return the server result, not a locally built item.
    setOnline(true);
    await wealth.getTrades('i1');
    expect(investmentCacheWarmed).toBe(false);
    const patched = await wealth.updateInvestment('i1', { name: 'Draft' });
    expect(patched.ok).toBe(true);
    expect(patched.investment.name).toBe('Server investment');
  });

  it('rejects online-only calls offline with the offline_only ApiError and never queues them', async () => {
    installFetch();
    setOnline(false);
    const cases: Array<[string, () => Promise<unknown>]> = [
      ['createInvite', () => modes.createInvite('space-a', 'member')],
      ['createSpace', () => modes.createSpace('couple', 'Rumah')],
      ['joinSpace', () => modes.joinSpace('123456')],
      ['setOrgPin', () => modes.setOrgPin('space-a', '123456')],
      ['removeOrgPin', () => modes.removeOrgPin('space-a')],
      ['unlockOrg', () => modes.unlockOrg('space-a', '123456')],
      ['refreshMarket', () => wealth.refreshMarket()],
      ['previewImport', () => wealth.previewImport(new File(['a,b'], 'import.csv', { type: 'text/csv' }))],
    ];
    for (const [name, fn] of cases) {
      try {
        await fn();
        throw new Error(name + ' should have rejected');
      } catch (e) {
        expect(e, name).toBeInstanceOf(ApiError);
        expect((e as ApiError).status, name).toBe(0);
        expect((e as ApiError).code, name).toBe('offline_only');
      }
    }
    expect(requests).toHaveLength(0);
    await refreshOfflineStatus();
    expect(getOfflineSnapshot()).toMatchObject({ pending: 0, failed: 0 });
    expect(await (await getOfflineStore()).listOutbox('user-a:space-a')).toHaveLength(0);
  });

  it('honours the bd:local-wipe window event', async () => {
    const fakeWindow = new EventTarget();
    vi.stubGlobal('window', fakeWindow);
    let schedule: any[] = [{ id: 'srv-0', title: 'Cached', date: '2026-12-01' }];
    handler = (req) => {
      const path = pathOf(req.url);
      if (path === '/api/schedule' && req.method === 'GET') return json({ items: schedule });
      if (path === '/api/schedule' && req.method === 'POST') return json({ ok: true, item: { id: 'srv-1', ...req.body } }, 201);
      throw new Error('unexpected ' + req.method + ' ' + path);
    };
    installFetch();
    setOnline(true);
    startOfflineSync();
    await modes.getSchedule();
    setOnline(false);
    await modes.createSchedule({ title: 'Offline', date: '2026-12-20', start_time: null, end_time: null, member_id: null, estimated_amount: 0, note: '' });
    await refreshOfflineStatus();
    expect(getOfflineSnapshot().pending).toBe(1);
    fakeWindow.dispatchEvent(new Event('bd:local-wipe'));
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 10));
      await refreshOfflineStatus();
      if (getOfflineSnapshot().pending === 0) break;
    }
    expect(getOfflineSnapshot().pending).toBe(0);
    await expect(modes.getSchedule()).rejects.toMatchObject({ code: 'offline_no_cache' });
  });
});
