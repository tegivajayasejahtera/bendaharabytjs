// Smoke test for the /aktivitas page's list component: it must render the empty state, day groups,
// rows, member display names and the Indonesian summaries without a browser.
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { openBd } from '$lib/db/idb';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import ActivityList from '$lib/features/audit/ActivityList.svelte';

let n = 0;
beforeEach(async () => {
  n++;
  await openBd('aktivitas' + n, 'test');
  ledger.clear();
  session.me = {
    user: { username: 'ani', display_name: 'Ani' }, member: { id: 'm1', role: 'owner', display_name: 'Ani', colour: 'cat-3' },
    ledger: { id: 'L1', name: 'RT', mode: 'couple', base_currency: 'IDR', setup_completed_at: null, version: 1 }, ledgers: [], server_time: '', today: '2026-12-10', app_version: 't', base_path: ''
  };
  ledger.apply('members', [{
    id: 'm1', ledger_id: 'L1', username: 'ani', display_name: 'Ani', colour: 'cat-3', role: 'owner', sort: 0,
    version: 1, created_at: '2026-12-01T00:00:00.000Z', created_by: null, updated_at: '2026-12-01T00:00:00.000Z', updated_by: null, deleted_at: null
  } as never], []);
  ledger.ready = true;
});

const activity = (over: Record<string, unknown> = {}) => ({
  id: 'a1', ledger_id: 'L1', kind: 'transactions', action: 'created', summary: 'Menambah 2 transaksi',
  detail: { transactions: { count: 2, ids: ['t1', 't2'] } }, count: 2, version: 1,
  created_at: new Date().toISOString(), created_by: 'm1', updated_at: new Date().toISOString(), updated_by: null, deleted_at: null,
  ...over
});

describe('ActivityList (Aktivitas page)', () => {
  it('shows the Indonesian empty state when nothing is logged yet', () => {
    const out = render(ActivityList);
    expect(out.body).toContain('Belum ada aktivitas');
  });

  it('renders a day group, the summary and the member display name', () => {
    ledger.apply('activities', [activity() as never], []);
    const out = render(ActivityList);
    expect(out.body).toContain('data-testid="activity-list"');
    expect(out.body).toContain('data-testid="activity-day-head"');
    expect(out.body).toContain('Hari ini');
    expect(out.body).toContain('Menambah 2 transaksi');
    expect(out.body).toContain('Ani');
    expect(out.body).toContain('data-kind="transactions"');
  });

  it('marks conflicts and lists the day count', () => {
    ledger.apply('activities', [
      activity({ id: 'a2', kind: 'conflict', action: 'mixed', summary: 'Konflik sinkron: 1 perubahan perlu dicek', count: 1, detail: { conflict: { count: 1 } } }),
      activity()
    ] as never, []);
    const out = render(ActivityList);
    expect(out.body).toContain('Konflik sinkron');
    expect(out.body).toContain('data-kind="conflict"');
    expect(out.body).toContain('<span>2</span>');
  });
});
