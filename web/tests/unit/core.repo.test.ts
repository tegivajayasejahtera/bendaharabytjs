import { beforeEach, describe, expect, it } from 'vitest';
import { openBd, getDb, outboxAll } from '$lib/db/idb';
import { repo, tombVersions } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import type { OutboxOp } from '$lib/api/types';

let n = 0;
beforeEach(async () => {
  n++;
  await openBd('test' + n, 'test');
  ledger.clear();
  tombVersions.clear();
  session.me = {
    user: { username: 'ani', display_name: 'Ani' }, member: { id: 'm1', role: 'owner', display_name: 'Ani', colour: 'cat-3' },
    ledger: { id: 'L1', name: 'RT', mode: 'couple', base_currency: 'IDR', setup_completed_at: null, version: 1 }, ledgers: [], server_time: '', today: '2026-12-10', app_version: 't', base_path: ''
  };
});

const txData = (over: Record<string, unknown> = {}) => ({
  kind: 'expense', date: '2026-12-10', account_id: 'a1', category_id: 'c1', amount: 32000, currency: 'IDR', rate_to_base: 1, member_id: 'm1', note: 'Nasi', ...over
});

/** Outbox ops for one entity (every user batch also queues one synced activity row, amendment A6). */
const opsOf = async (entity: string) => (await outboxAll()).filter((o) => o.entity === entity);

describe('repo', () => {
  it('save creates a complete row and one outbox op', async () => {
    const row = await repo.save('transactions', txData());
    expect(row.version).toBe(0);
    expect((row as any).base_amount).toBe(32000);
    expect((row as any).tag_ids).toEqual([]);
    const ops = await opsOf('transactions');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ entity: 'transactions', op: 'upsert', base_version: 0, state: 'queued' });
    expect(ops[0].data).not.toHaveProperty('version');
    expect(ops[0].data).not.toHaveProperty('id');
    // …and exactly one activity row for the batch.
    expect(await opsOf('activities')).toHaveLength(1);
    expect(ledger.transactions).toHaveLength(1);
  });

  it('coalesces repeated saves of the same row into one op (keeps op_id)', async () => {
    const row = await repo.save('transactions', txData());
    const first = (await outboxAll())[0];
    await repo.save('transactions', { id: row.id, amount: 50000 });
    const ops = await opsOf('transactions');
    expect(ops).toHaveLength(1);
    expect(ops[0].op_id).toBe(first.op_id);
    expect(ops[0].data!.amount).toBe(50000);
    expect(await opsOf('activities')).toHaveLength(2);
    expect(ledger.get('transactions', row.id)!.amount).toBe(50000);
  });

  it('deleting an unsynced create removes op and row entirely', async () => {
    const row = await repo.save('transactions', txData());
    await repo.remove('transactions', row.id);
    expect(await opsOf('transactions')).toHaveLength(0);
    // The create and the delete each logged one activity, so the log keeps both.
    expect(await opsOf('activities')).toHaveLength(2);
    expect(ledger.transactions).toHaveLength(0);
    const db = await getDb();
    expect(await db.get('transactions', row.id)).toBeUndefined();
  });

  it('deleting a synced row queues a delete with its version, then restore re-upserts', async () => {
    const db = await getDb();
    const synced = { id: 't1', ledger_id: 'L1', ...txData(), base_amount: 32000, to_amount: null, orig_amount: null, orig_currency: null, to_account_id: null, tag_ids: [], parent_id: null, recurring_id: null, occurrence_date: null, loan_id: null, instalment_no: null, goal_id: null, version: 7, created_at: 'x', created_by: 'm1', updated_at: 'x', updated_by: 'm1', deleted_at: null };
    await db.put('transactions', synced);
    ledger.apply('transactions', [synced as never], []);
    await repo.remove('transactions', 't1');
    let ops = await opsOf('transactions');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'delete', base_version: 7, id: 't1' });
    expect(ledger.transactions).toHaveLength(0);
    // undo while the delete is still queued -> becomes an upsert with the same base_version
    await repo.restore('transactions', synced as never);
    ops = await opsOf('transactions');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'upsert', base_version: 7 });
    expect(ledger.transactions).toHaveLength(1);
  });

  it('restore after the delete was pushed uses the tombstone version', async () => {
    tombVersions.set('transactions:t2', 12);
    await repo.restore('transactions', { id: 't2', ledger_id: 'L1', ...txData(), version: 7 } as never);
    const ops = await outboxAll();
    expect(ops[0]).toMatchObject({ op: 'upsert', base_version: 12 });
  });

  it('batch writes several entities atomically in order', async () => {
    await repo.batch([
      { entity: 'accounts', id: 'a-new', data: { name: 'Bank', kind: 'bank' } },
      { entity: 'transactions', id: 't-new', data: txData({ account_id: 'a-new' }) }
    ]);
    const ops: OutboxOp[] = (await outboxAll()).filter((o) => o.entity !== 'activities');
    expect(ops.map((o) => o.entity)).toEqual(['accounts', 'transactions']);
    // One activity summarises the whole batch instead of one row per entity.
    const acts = await opsOf('activities');
    expect(acts).toHaveLength(1);
    expect(acts[0].data).toMatchObject({ kind: 'mixed', action: 'created', count: 2, summary: 'Menambah 2 data' });
    expect(acts[0].data!.detail).toEqual({
      accounts: { count: 1, ids: ['a-new'] }, transactions: { count: 1, ids: ['t-new'] }
    });
    expect(ledger.accounts[0].currency).toBe('IDR');
  });

  it('members and ledgers only send writable fields', async () => {
    const db = await getDb();
    const m = { id: 'm1', ledger_id: 'L1', username: 'ani', display_name: 'Ani', colour: 'cat-3', role: 'owner', sort: 0, version: 3, created_at: 'x', created_by: null, updated_at: 'x', updated_by: null, deleted_at: null };
    await db.put('members', m);
    await repo.save('members', { id: 'm1', display_name: 'Anito' });
    const op = (await outboxAll())[0];
    expect(Object.keys(op.data!).sort()).toEqual(['colour', 'display_name', 'sort']);
  });

  it('computes base_amount for foreign currency', async () => {
    const row = await repo.save('transactions', txData({ currency: 'USD', amount: 1999, rate_to_base: 16250.5 }));
    expect((row as any).base_amount).toBe(324847);
  });

  it('strips reactive-proxy style data via JSON clone', async () => {
    const proxyLike = new Proxy({ a: 1 } as Record<string, unknown>, {});
    const row = await repo.save('transactions', txData({ tag_ids: [proxyLike as never] }));
    expect(row.id).toBeTruthy();
  });
});