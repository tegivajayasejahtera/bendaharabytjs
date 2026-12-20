import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBd, getDb, outboxAll, conflictsAll, metaGet, metaSet } from '$lib/db/idb';
import { repo, tombVersions } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { syncStatus } from '$lib/sync/status.svelte';
import { push, pull, runCycle, _reset } from '$lib/sync/engine';

let n = 0;
type Handler = (url: string, init: RequestInit) => { status?: number; body?: unknown } | Promise<{ status?: number; body?: unknown }>;
let handlers: Record<string, Handler> = {};
const calls: { url: string; body?: any }[] = [];

beforeEach(async () => {
  n++;
  _reset();
  handlers = {};
  calls.length = 0;
  await openBd('sync' + n, 'test');
  ledger.clear();
  tombVersions.clear();
  syncStatus.state = 'idle';
  session.me = {
    user: { username: 'ani', display_name: 'Ani' }, member: { id: 'm1', role: 'owner', display_name: 'Ani', colour: 'cat-3' },
    ledger: { id: 'L1', name: 'RT', mode: 'couple', base_currency: 'IDR', setup_completed_at: null, version: 1 }, ledgers: [], server_time: '', today: '2026-12-10', app_version: 't', base_path: ''
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    let body: any;
    try { body = init.body ? JSON.parse(init.body as string) : undefined; } catch { body = undefined; }
    calls.push({ url, body });
    const key = Object.keys(handlers).find((k) => url.includes(k));
    const res = key ? await handlers[key](url, init) : { status: 404, body: { error: 'nf', code: 'not_found' } };
    const status = res.status ?? 200;
    return new Response(JSON.stringify(res.body ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

const tx = (over: Record<string, unknown> = {}) => ({ kind: 'expense', date: '2026-12-10', account_id: 'a1', category_id: 'c1', amount: 32000, currency: 'IDR', rate_to_base: 1, member_id: 'm1', note: 'x', ...over });
const serverRow = (id: string, version: number, over: Record<string, unknown> = {}) => ({
  id, ledger_id: 'L1', ...tx(), base_amount: 32000, to_amount: null, orig_amount: null, orig_currency: null, to_account_id: null, tag_ids: [], parent_id: null, recurring_id: null,
  occurrence_date: null, loan_id: null, instalment_no: null, goal_id: null, version, created_at: 'a', created_by: 'm1', updated_at: 'b', updated_by: 'm1', deleted_at: null, ...over
});

// These specs cover push/pull mechanics, so every write passes { audit: false }: the synced activity
// row (amendment A6) would otherwise add a second outbox op and change the batches under test.
// The audit mapping itself is covered by tests/unit/features.audit.test.ts.
describe('sync push', () => {
  it('applied: replaces the local row with the server row and clears the op', async () => {
    const row = await repo.save('transactions', tx(), { audit: false });
    const ops = await outboxAll();
    handlers['/sync/push'] = () => ({ body: { results: [{ op_id: ops[0].op_id, status: 'applied', id: row.id, version: 5, row: serverRow(row.id, 5) }] } });
    await push();
    expect(await outboxAll()).toHaveLength(0);
    expect(ledger.get('transactions', row.id)!.version).toBe(5);
    expect(ledger.get('transactions', row.id)!._pending).toBeUndefined();
  });

  it('rebases a later queued edit when an earlier op is applied', async () => {
    const row = await repo.save('transactions', tx(), { audit: false });
    const first = (await outboxAll())[0];
    let sent = 0;
    handlers['/sync/push'] = async (_u, init) => {
      const body = JSON.parse(init.body as string);
      if (sent++ === 0) {
        // user edits while the push is in flight
        await repo.save('transactions', { id: row.id, amount: 9999 }, { audit: false });
        return { body: { results: [{ op_id: first.op_id, status: 'applied', id: row.id, version: 8, row: serverRow(row.id, 8) }] } };
      }
      return { body: { results: body.ops.map((o: any) => ({ op_id: o.op_id, status: 'applied', id: o.id, version: 9, row: serverRow(o.id, 9, { amount: 9999 }) })) } };
    };
    await push();
    expect(sent).toBe(2); // the rebased edit went out in the next batch with base_version 8
    expect(await outboxAll()).toHaveLength(0);
    expect(ledger.get('transactions', row.id)!.amount).toBe(9999);
    expect(ledger.get('transactions', row.id)!.version).toBe(9);
  });

  it('conflict: drops ops, stores a Konflik entry and takes the server copy', async () => {
    const row = await repo.save('transactions', tx({ amount: 1000 }), { audit: false });
    const op = (await outboxAll())[0];
    const server = serverRow(row.id, 3, { amount: 2000, base_amount: 2000 });
    handlers['/sync/push'] = () => ({ body: { results: [{ op_id: op.op_id, status: 'conflict', id: row.id, server }] } });
    await push();
    expect(await outboxAll()).toHaveLength(0);
    const c = await conflictsAll();
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ kind: 'conflict', id: row.id });
    expect(c[0].mine!.amount).toBe(1000);
    expect(ledger.get('transactions', row.id)!.amount).toBe(2000);
    expect(syncStatus.conflicts).toBe(1);
  });

  it('rejected create is removed locally and recorded', async () => {
    const row = await repo.save('transactions', tx(), { audit: false });
    const op = (await outboxAll())[0];
    handlers['/sync/push'] = () => ({ body: { results: [{ op_id: op.op_id, status: 'rejected', id: row.id, code: 'validation', error: 'Nominal harus lebih dari 0.' }] } });
    await push();
    expect(ledger.transactions).toHaveLength(0);
    const c = await conflictsAll();
    expect(c[0]).toMatchObject({ kind: 'rejected', error: 'Nominal harus lebih dari 0.' });
  });

  it('gone removes the row and logs it', async () => {
    const db = await getDb();
    const r = serverRow('t9', 4);
    await db.put('transactions', r);
    ledger.apply('transactions', [r as never], []);
    await repo.save('transactions', { id: 't9', amount: 5 }, { audit: false });
    const op = (await outboxAll())[0];
    handlers['/sync/push'] = () => ({ body: { results: [{ op_id: op.op_id, status: 'gone', id: 't9' }] } });
    await push();
    expect(ledger.transactions).toHaveLength(0);
    expect((await conflictsAll())[0].kind).toBe('gone');
  });

  it('applied delete records the tombstone version for undo', async () => {
    const db = await getDb();
    const r = serverRow('t5', 6);
    await db.put('transactions', r);
    ledger.apply('transactions', [r as never], []);
    await repo.remove('transactions', 't5', { audit: false });
    const op = (await outboxAll())[0];
    handlers['/sync/push'] = () => ({ body: { results: [{ op_id: op.op_id, status: 'applied', id: 't5', version: 11 }] } });
    await push();
    expect(tombVersions.get('transactions:t5')).toBe(11);
  });

  it('5xx puts ops back in the queue and reports an error state', async () => {
    await repo.save('transactions', tx(), { audit: false });
    handlers['/sync/push'] = () => ({ status: 503, body: { error: 'x' } });
    await runCycle();
    const ops = await outboxAll();
    expect(ops[0].state).toBe('queued');
    expect(ops[0].attempts).toBe(1);
    expect(syncStatus.state).toBe('error');
    _reset();
  });

  it('401 stops the engine with auth state', async () => {
    await repo.save('transactions', tx(), { audit: false });
    handlers['/sync/push'] = () => ({ status: 403, body: { error: 'x', code: 'forbidden' } });
    await runCycle();
    expect(syncStatus.state).toBe('auth');
    _reset();
  });

  it('a 400 on a batch is split until the bad op is isolated', async () => {
    const a = await repo.save('transactions', tx({ note: 'a' }), { audit: false });
    const b = await repo.save('transactions', tx({ note: 'b' }), { audit: false });
    const c = await repo.save('transactions', tx({ note: 'c' }), { audit: false });
    handlers['/sync/push'] = (_u, init) => {
      const body = JSON.parse(init.body as string);
      if (body.ops.some((o: any) => o.id === b.id)) return body.ops.length > 1 ? { status: 400, body: { error: 'bad', code: 'bad_request' } } : { status: 400, body: { error: 'Nama tidak valid', code: 'validation' } };
      return { body: { results: body.ops.map((o: any) => ({ op_id: o.op_id, status: 'applied', id: o.id, version: 2, row: serverRow(o.id, 2) })) } };
    };
    await push();
    expect(await outboxAll()).toHaveLength(0);
    const k = await conflictsAll();
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ kind: 'rejected', id: b.id });
    expect(ledger.get('transactions', a.id)!.version).toBe(2);
    expect(ledger.get('transactions', c.id)!.version).toBe(2);
  });
});

describe('sync pull', () => {
  it('applies pages, stores the cursor, drops tombstones', async () => {
    const db = await getDb();
    const old = serverRow('t1', 1);
    await db.put('transactions', old);
    ledger.apply('transactions', [old as never], []);
    let page = 0;
    handlers['/sync/pull'] = () => {
      page++;
      if (page === 1) return { body: { since: 0, cursor: 10, has_more: true, changes: { transactions: [serverRow('t2', 9), serverRow('t1', 10, { deleted_at: 'z' })] } } };
      return { body: { since: 10, cursor: 12, has_more: false, changes: { categories: [{ id: 'c9', ledger_id: 'L1', parent_id: null, kind: 'expense', name: 'X', icon: 'zap', colour: 'cat-1', system_key: null, sort: 1, archived: 0, version: 12, created_at: 'a', created_by: null, updated_at: 'a', updated_by: null, deleted_at: null }] } } };
    };
    await pull();
    expect(ledger.transactions.map((t) => t.id)).toEqual(['t2']);
    expect(ledger.categories).toHaveLength(1);
    expect(await metaGet('cursor')).toBe(12);
    expect(calls.some((c) => c.url.includes('since=10'))).toBe(true);
  });

  it('keeps local rows with queued edits', async () => {
    const row = await repo.save('transactions', tx({ note: 'local' }), { audit: false });
    handlers['/sync/pull'] = () => ({ body: { since: 0, cursor: 3, has_more: false, changes: { transactions: [serverRow(row.id, 3, { note: 'server' })] } } });
    await pull();
    expect(ledger.get('transactions', row.id)!.note).toBe('local');
  });

  it('410 pushes first, clears local stores and resyncs from 0', async () => {
    const db = await getDb();
    const old = serverRow('t1', 1);
    await db.put('transactions', old);
    ledger.apply('transactions', [old as never], []);
    await metaSet('cursor', 99);
    let first = true;
    handlers['/sync/pull'] = (u) => {
      if (first) {
        first = false;
        return { status: 410, body: { error: 'resync', code: 'resync_required' } };
      }
      expect(u).toContain('since=0');
      return { body: { since: 0, cursor: 5, has_more: false, changes: { transactions: [serverRow('t7', 5)] } } };
    };
    await pull();
    expect(ledger.transactions.map((t) => t.id)).toEqual(['t7']);
    expect(await metaGet('cursor')).toBe(5);
  });
});
