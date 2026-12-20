import { beforeEach, describe, expect, it } from 'vitest';
import { openBd, outboxAll } from '$lib/db/idb';
import { activityFromWrites, repo, type BatchWrite } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';

let n = 0;
beforeEach(async () => {
  n++;
  await openBd('audit' + n, 'test');
  ledger.clear();
  session.me = {
    user: { username: 'ani', display_name: 'Ani' }, member: { id: 'm1', role: 'owner', display_name: 'Ani', colour: 'cat-3' },
    ledger: { id: 'L1', name: 'RT', mode: 'couple', base_currency: 'IDR', setup_completed_at: null, version: 1 }, ledgers: [], server_time: '', today: '2026-12-10', app_version: 't', base_path: ''
  };
});

const txData = (over: Record<string, unknown> = {}) => ({
  kind: 'expense', date: '2026-12-10', account_id: 'a1', category_id: 'c1', amount: 32000, currency: 'IDR', rate_to_base: 1, member_id: 'm1', note: 'Nasi', ...over
});
const activities = () => ledger.activities;
const last = () => ledger.activities[0];

describe('activity log (batch audit)', () => {
  it('logs one activity per successful save, attributed to the signed-in member', async () => {
    const row = await repo.save('transactions', txData());
    expect(activities()).toHaveLength(1);
    expect(last()).toMatchObject({
      ledger_id: 'L1', kind: 'transactions', action: 'created', summary: 'Menambah transaksi', count: 1,
      created_by: 'm1', updated_by: 'm1', version: 0, deleted_at: null, _pending: 1
    });
    expect(last().detail).toEqual({ transactions: { count: 1, ids: [row.id] } });
    // The activity is a normal synced row: one queued outbox op with only writable fields.
    const op = (await outboxAll()).find((o) => o.entity === 'activities')!;
    expect(op).toMatchObject({ entity: 'activities', op: 'upsert', base_version: 0, state: 'queued' });
    expect(Object.keys(op.data!).sort()).toEqual(['action', 'count', 'detail', 'kind', 'summary']);
  });

  it('summarises a multi-row batch in the plural ("Menambah 2 transaksi")', async () => {
    await repo.batch([
      { entity: 'transactions', id: 't1', data: txData({ note: 'a' }) },
      { entity: 'transactions', id: 't2', data: txData({ note: 'b' }) }
    ]);
    expect(activities()).toHaveLength(1);
    expect(last()).toMatchObject({ kind: 'transactions', action: 'created', summary: 'Menambah 2 transaksi', count: 2 });
    expect(last().detail).toEqual({ transactions: { count: 2, ids: ['t1', 't2'] } });
  });

  it('uses kind "mixed" when one batch touches several entities', async () => {
    await repo.batch([
      { entity: 'accounts', id: 'a-new', data: { name: 'Bank', kind: 'bank' } },
      { entity: 'budgets', id: 'bud:c1:2026-12', data: { category_id: 'c1', month: '2026-12', amount: 500000 } },
      { entity: 'transactions', id: 't-new', data: txData({ account_id: 'a-new' }) }
    ]);
    expect(last()).toMatchObject({ kind: 'mixed', action: 'created', summary: 'Menambah 3 data', count: 3 });
    expect(last().detail).toEqual({
      accounts: { count: 1, ids: ['a-new'] },
      budgets: { count: 1, ids: ['bud:c1:2026-12'] },
      transactions: { count: 1, ids: ['t-new'] }
    });
  });

  it('logs deletes and edits with the right verb', async () => {
    const row = await repo.save('transactions', txData());
    await repo.save('transactions', { id: row.id, amount: 50000 });
    await repo.remove('transactions', row.id);
    expect(activities()).toHaveLength(3);
    expect(activities().find((a) => a.action === 'updated')).toMatchObject({ summary: 'Mengubah transaksi' });
    expect(activities().find((a) => a.action === 'deleted')).toMatchObject({ summary: 'Menghapus transaksi' });
  });

  it('caps detail ids at 20 per entity but keeps the full count', async () => {
    const ops = Array.from({ length: 25 }, (_, i) => ({ entity: 'transactions' as const, id: 't' + i, data: txData({ note: 'n' + i }) }));
    await repo.batch(ops);
    expect(last()).toMatchObject({ count: 25, summary: 'Menambah 25 transaksi' });
    const detail = last().detail.transactions as { count: number; ids: string[] };
    expect(detail.count).toBe(25);
    expect(detail.ids).toHaveLength(20);
  });

  it('never audits itself and honours audit:false', async () => {
    await repo.batch([{ entity: 'transactions', id: 't1', data: txData() }], { audit: false });
    expect(activities()).toHaveLength(0);
    expect((await outboxAll()).some((o) => o.entity === 'activities')).toBe(false);
    // Writing an activity directly through the repo path does not create a second one.
    await repo.save('activities', { kind: 'settings', action: 'updated', summary: 'Mengubah pengaturan', detail: {}, count: 1 }, { audit: false });
    expect(await outboxAll()).toHaveLength(2);
    expect(activities()).toHaveLength(1);
  });

  it('accepts a summary override for special batches', async () => {
    await repo.batch([{ entity: 'transactions', id: 't1', data: txData() }], { summary: 'Menambah data demo' });
    expect(last()).toMatchObject({ summary: 'Menambah data demo', kind: 'transactions', count: 1 });
  });
});

describe('activityFromWrites (pure mapping)', () => {
  const w = (entity: BatchWrite['entity'], id: string, kind: BatchWrite['kind']): BatchWrite => ({ entity, id, kind });

  it('maps entities to Indonesian nouns and actions to verbs', () => {
    const cases: [BatchWrite[], string, string, string][] = [
      [[w('transactions', 'a', 'created')], 'transactions', 'created', 'Menambah transaksi'],
      [[w('budgets', 'b', 'updated')], 'budgets', 'updated', 'Mengubah anggaran'],
      [[w('accounts', 'c', 'deleted')], 'accounts', 'deleted', 'Menghapus akun'],
      [[w('recurring', 'r1', 'created'), w('recurring', 'r2', 'created')], 'recurring', 'created', 'Menambah 2 tagihan rutin'],
      [[w('card_statements', 's', 'deleted'), w('card_statements', 't', 'deleted')], 'card_statements', 'deleted', 'Menghapus 2 tagihan kartu']
    ];
    for (const [writes, kind, action, summary] of cases) {
      expect(activityFromWrites(writes)).toMatchObject({ kind, action, summary, count: writes.length });
    }
  });

  it('marks a mixed batch and falls back to "data"', () => {
    const a = activityFromWrites([w('transactions', 'a', 'created'), w('tags', 'b', 'deleted')]);
    expect(a).toMatchObject({ kind: 'mixed', action: 'mixed', summary: 'Memperbarui 2 data', count: 2 });
    expect(a.detail).toEqual({ transactions: { count: 1, ids: ['a'] }, tags: { count: 1, ids: ['b'] } });
  });

  it('respects summary/kind/action/maxIds overrides', () => {
    const writes = Array.from({ length: 3 }, (_, i) => w('transactions', 't' + i, 'created'));
    const a = activityFromWrites(writes, { summary: 'Impor transaksi', kind: 'mixed', action: 'created', maxIds: 2 });
    expect(a).toMatchObject({ kind: 'mixed', action: 'created', summary: 'Impor transaksi', count: 3 });
    expect((a.detail.transactions as { ids: string[] }).ids).toEqual(['t0', 't1']);
  });
});
