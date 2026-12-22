// Sync engine (SPEC §6.4): push -> pull -> receipts -> rates, single flight across tabs.
import { api, ApiError } from '$lib/api/client';
import { getDb, metaGet, metaSet, clearEntityStores, conflictCount } from '$lib/db/idb';
import { repoHooks, tombVersions, refreshQueued, broadcast } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { ui } from '$lib/stores/ui.svelte';
import { syncStatus } from './status.svelte';
import { uploadPendingReceipts } from './receipts';
import { refreshRates } from './rates';
import { logSyncConflicts } from './conflicts';
import { haptic } from '$lib/motion/haptics';
import { SYNC_ENTITIES } from '$lib/api/types';
import type { ConflictEntry, EntityName, OutboxOp, PullResponse, PushOpWire, PushResponse, PushResult, Row } from '$lib/api/types';

let timer: ReturnType<typeof setTimeout> | null = null;
let interval: ReturnType<typeof setInterval> | null = null;
let failures = 0;
let started = false;
let running: Promise<void> | null = null;
let stopped = false;

export function schedule(ms = 400) {
  if (stopped) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runCycle();
  }, ms);
}

function backoff() {
  failures++;
  schedule(Math.min(2000 * 2 ** failures, 300000));
}

/** Run one full cycle now (button "Sinkronkan sekarang", pull-to-refresh). Resolves when finished. */
export async function runNow(): Promise<void> {
  if (stopped) stopped = false;
  await runCycle();
}

export function runCycle(): Promise<void> {
  if (running) return running;
  running = withLock(cycle).finally(() => {
    running = null;
  });
  return running;
}

async function withLock(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks) {
    await locks.request('bd-sync', { ifAvailable: true }, async (lock) => {
      if (lock) await fn();
    });
  } else await fn();
}

async function cycle(): Promise<void> {
  if (stopped) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    syncStatus.state = 'offline';
    return;
  }
  syncStatus.state = 'syncing';
  const hadQueue = syncStatus.queued > 0;
  try {
    const conflicts = await push();
    if (conflicts > 0) await logSyncConflicts(conflicts).catch(() => {});
    await pull();
    await uploadPendingReceipts().catch(() => {});
    await refreshRates().catch(() => {});
    failures = 0;
    const at = new Date().toISOString();
    syncStatus.lastOkAt = at;
    syncStatus.lastError = null;
    syncStatus.state = 'idle';
    await metaSet('last_ok_sync_at', at);
    await refreshQueued();
    if (hadQueue && syncStatus.queued === 0) haptic('success');
  } catch (e) {
    await requeueInflight();
    if (e instanceof ApiError && e.auth) {
      syncStatus.state = 'auth';
      stopped = true;
      return;
    }
    if (e instanceof ApiError && e.status === 0) syncStatus.state = 'offline';
    else syncStatus.state = 'error';
    syncStatus.lastError = e instanceof Error ? e.message : String(e);
    backoff();
  } finally {
    await refreshQueued();
    // A write that lands while this cycle runs (a big demo/import batch) would otherwise wait for the
    // next interval tick. Converge immediately instead.
    if (!stopped && syncStatus.queued > 0 && typeof navigator !== 'undefined' && navigator.onLine !== false) schedule(300);
    syncStatus.conflicts = await conflictCount();
  }
}

// ---------------------------------------------------------------------- push

/**
 * Put in-flight operations back in the queue. Runs on every sync error and at start(), so a tab that
 * closed, reloaded or threw mid-push can never strand rows in 'inflight' forever.
 * An operation that keeps failing is turned into a visible Konflik entry and dropped from the queue,
 * because the local row is still in its entity store and the user can retry from /konflik.
 */
async function requeueInflight(): Promise<void> {
  try {
    const db = await getDb();
    const stuck = ((await db.getAll('outbox')) as OutboxOp[]).filter((o) => o.state === 'inflight');
    for (const o of stuck) {
      const attempts = (o.attempts ?? 0) + 1;
      if (attempts > 8) {
        await db.put('conflicts', {
          op_id: o.op_id, kind: 'failed', entity: o.entity, id: o.id, op: o.op,
          mine: o.op === 'delete' ? null : (o.data ?? null), server: null,
          error: 'Perubahan gagal dikirim beberapa kali. Buka halaman Konflik untuk mengirim ulang.', at: new Date().toISOString()
        });
        await db.delete('outbox', o.seq!);
        continue;
      }
      await db.put('outbox', { ...o, state: 'queued', attempts });
    }
  } catch {
    /* ignore */
  }
}

function toWire(o: OutboxOp): PushOpWire {
  const w: PushOpWire = { op_id: o.op_id, entity: o.entity, id: o.id, op: o.op, base_version: o.base_version, client_at: o.client_at };
  if (o.op === 'upsert') w.data = o.data;
  return w;
}

async function sendBatch(ops: OutboxOp[]): Promise<PushResult[]> {
  try {
    const clientId = (await metaGet<string>('client_id')) ?? '';
    const res = await api<PushResponse>('/sync/push', { method: 'POST', body: { client_id: clientId, ops: ops.map(toWire) } });
    return res.results;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 400 || e.status === 413)) {
      if (ops.length === 1) return [{ op_id: ops[0].op_id, status: 'rejected', id: ops[0].id, code: e.code, error: e.message }];
      const mid = ops.length >> 1;
      return [...(await sendBatch(ops.slice(0, mid))), ...(await sendBatch(ops.slice(mid)))];
    }
    throw e;
  }
}

/** Push queued ops. Returns how many NEW conflicts were recorded (activities excluded). */
export async function push(): Promise<number> {
  let loggedConflicts = 0;
  for (;;) {
    const db = await getDb();
    const all = (await db.getAll('outbox')) as OutboxOp[];
    const batch = all.filter((o) => o.state === 'queued').slice(0, 100);
    if (!batch.length) return loggedConflicts;
    const tx = db.transaction('outbox', 'readwrite');
    for (const o of batch) {
      o.state = 'inflight';
      await tx.store.put(o);
    }
    await tx.done;
    const results = await sendBatch(batch);
    const byId = new Map(results.map((r) => [r.op_id, r]));
    // One transaction for the whole batch: it either lands completely or not at all.
    const { conflicts: newConflicts, nonActivity: nonActivityConflicts, refetch } = await applyResults(batch, byId);
    loggedConflicts += nonActivityConflicts;
    await refetchRejected(refetch);
    if (newConflicts > 0) {
      haptic('warning');
      ui.toast(newConflicts + ' konflik perlu dicek', { tone: 'warning', action: { label: 'Lihat', run: () => void import('$app/navigation').then((n) => n.goto(location.pathname.replace(/\/[^/]*$/, '') + '/konflik')) } });
    }
    syncStatus.conflicts = await conflictCount();
    await refreshQueued();
  }
}
/**
 * Apply every result of a push batch inside ONE IndexedDB transaction.
 *
 * The previous design opened one readwrite transaction per operation. On this app that is both slow
 * (90 sequential transactions) and fragile: a single transaction that never settled stranded the
 * remaining rows in the outbox as 'inflight' forever, so the queue looked stuck at "89 antre" while
 * the server already had the data. One transaction is atomic, cannot interleave with concurrent
 * repo writes, and finishes in a fraction of the time.
 */
async function applyResults(batch: OutboxOp[], byId: Map<string, PushResult>): Promise<{ conflicts: number; nonActivity: number; refetch: { entity: EntityName; id: string }[] }> {
  const db = await getDb();
  const entities = [...new Set(batch.map((o) => o.entity))];
  const tx = db.transaction([...entities, 'outbox', 'conflicts'], 'readwrite');
  const outbox = tx.objectStore('outbox');
  const conflicts = tx.objectStore('conflicts');
  const applied: { entity: EntityName; ups: Row[]; rem: string[] }[] = [];
  const refetch: { entity: EntityName; id: string }[] = [];
  let newConflicts = 0;
  let nonActivityConflicts = 0;

  for (const op of batch) {
    const entity = op.entity;
    const store = tx.objectStore(entity);
    const r = byId.get(op.op_id);
    if (!r) {
      // The server returned no result for this op: keep it queued for the next cycle.
      await outbox.put({ ...op, state: 'queued', attempts: (op.attempts ?? 0) + 1 });
      continue;
    }
    await outbox.delete(op.seq!);

    const later = ((await outbox.index('id').getAll(op.id)) as OutboxOp[]).filter((o) => o.entity === entity && (o.seq ?? 0) > (op.seq ?? 0));
    let upsert: Row | null = null;
    let removeId: string | null = null;
    let entry: ConflictEntry | null = null;
    let needsRefetch = false;

    const mineOf = (): Record<string, unknown> | null => {
      const last = later.length ? later[later.length - 1] : op;
      return last.op === 'delete' ? null : (last.data ?? null);
    };

    if (r.status === 'applied' || r.status === 'duplicate') {
      const version = r.version ?? r.row?.version ?? 0;
      if (op.op === 'delete') {
        tombVersions.set(entity + ':' + op.id, version);
        for (const o of later) {
          o.base_version = version;
          await outbox.put(o);
        }
      } else {
        for (const o of later) {
          o.base_version = version;
          await outbox.put(o);
        }
        const local = (await store.get(op.id)) as Row | undefined;
        if (later.length) {
          if (local) {
            local.version = version;
            local._pending = later.length;
            await store.put(local);
            upsert = local;
          }
        } else if (r.row && r.row.deleted_at) {
          await store.delete(op.id);
          removeId = op.id;
        } else if (r.row) {
          await store.put(r.row);
          upsert = r.row;
        } else if (local) {
          local.version = version;
          delete local._pending;
          delete local._local;
          await store.put(local);
          upsert = local;
        }
      }
    } else if (r.status === 'conflict') {
      for (const o of later) await outbox.delete(o.seq!);
      entry = { op_id: op.op_id, kind: 'conflict', entity, id: op.id, op: op.op, mine: mineOf(), server: r.server ?? null, at: new Date().toISOString() };
      if (!r.server || r.server.deleted_at) {
        await store.delete(op.id);
        removeId = op.id;
      } else {
        await store.put(r.server);
        upsert = r.server;
      }
    } else if (r.status === 'rejected') {
      for (const o of later) await outbox.delete(o.seq!);
      entry = { op_id: op.op_id, kind: 'rejected', entity, id: op.id, op: op.op, mine: mineOf(), server: null, code: r.code, error: r.error, at: new Date().toISOString() };
      if (op.base_version === 0) {
        await store.delete(op.id);
        removeId = op.id;
      } else needsRefetch = true;
    } else {
      for (const o of later) await outbox.delete(o.seq!);
      entry = { op_id: op.op_id, kind: 'gone', entity, id: op.id, op: op.op, mine: mineOf(), server: null, at: new Date().toISOString() };
      await store.delete(op.id);
      removeId = op.id;
    }

    if (entry) {
      await conflicts.put(entry);
      newConflicts++;
      if (entity !== 'activities') nonActivityConflicts++;
    }
    if (needsRefetch) refetch.push({ entity, id: op.id });
    if (upsert || removeId) applied.push({ entity, ups: upsert ? [upsert] : [], rem: removeId ? [removeId] : [] });
  }

  await tx.done;
  for (const a of applied) ledger.apply(a.entity, a.ups, a.rem);
  if (newConflicts) broadcast({ type: 'status' });
  return { conflicts: newConflicts, nonActivity: nonActivityConflicts, refetch };
}

/** A rejected update needs the server copy; do it after the batch transaction closed. */
async function refetchRejected(refetch: { entity: EntityName; id: string }[]): Promise<void> {
  for (const { entity, id } of refetch) {
    try {
      const row = await api<Row>('/' + entity + '/' + id);
      const db = await getDb();
      if (row.deleted_at) {
        await db.delete(entity, id);
        ledger.apply(entity, [], [id]);
      } else {
        await db.put(entity, row);
        ledger.apply(entity, [row], []);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        const db = await getDb();
        await db.delete(entity, id);
        ledger.apply(entity, [], [id]);
      }
    }
  }
}

// ---------------------------------------------------------------------- pull

export async function pull(): Promise<void> {
  let cursor = (await metaGet<number>('cursor')) ?? 0;
  let resynced = false;
  for (;;) {
    let page: PullResponse;
    try {
      page = await api<PullResponse>('/sync/pull?since=' + cursor + '&limit=1000');
    } catch (e) {
      if (e instanceof ApiError && e.status === 410 && !resynced) {
        resynced = true;
        await push();
        await clearEntityStores();
        ledger.load({});
        cursor = 0;
        continue;
      }
      throw e;
    }
    await applyPage(page);
    cursor = page.cursor;
    if (!page.has_more) break;
  }
}

async function applyPage(page: PullResponse): Promise<void> {
  const db = await getDb();
  const entities = SYNC_ENTITIES.filter((e) => (page.changes[e]?.length ?? 0) > 0);
  const tx = db.transaction([...entities, 'outbox', 'meta'], 'readwrite');
  const pendingIds = new Set(((await tx.objectStore('outbox').getAll()) as OutboxOp[]).map((o) => o.entity + ':' + o.id));
  const applied: { entity: EntityName; ups: Row[]; rem: string[] }[] = [];
  for (const e of entities) {
    const store = tx.objectStore(e);
    const ups: Row[] = [];
    const rem: string[] = [];
    for (const row of (page.changes[e] ?? []) as Row[]) {
      if (pendingIds.has(e + ':' + row.id)) continue;
      const local = (await store.get(row.id)) as Row | undefined;
      if (local && (local._pending ?? 0) > 0) continue;
      if (row.deleted_at) {
        await store.delete(row.id);
        rem.push(row.id);
      } else {
        await store.put(row);
        ups.push(row);
      }
    }
    applied.push({ entity: e, ups, rem });
  }
  await tx.objectStore('meta').put({ key: 'cursor', value: page.cursor });
  await tx.objectStore('meta').put({ key: 'last_pull_at', value: new Date().toISOString() });
  await tx.done;
  for (const a of applied) ledger.apply(a.entity, a.ups, a.rem);
  if (applied.length) broadcast({ type: 'status' });
  void session;
}

// ------------------------------------------------------------------- lifecycle

export function start() {
  if (started) return;
  started = true;
  stopped = false;
  // Recover anything a previous tab or a crashed cycle left mid-flight.
  void requeueInflight();
  repoHooks.afterWrite = () => schedule(400);
  window.addEventListener('online', () => {
    failures = 0;
    schedule(200);
  });
  window.addEventListener('offline', () => {
    syncStatus.state = 'offline';
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(200);
  });
  interval = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine) void runCycle();
  }, 60000);
  schedule(50);
}

export function stop() {
  stopped = true;
  if (timer) clearTimeout(timer);
  if (interval) clearInterval(interval);
  interval = null;
  started = false;
}

/** Test helper: reset module state. */
export function _reset() {
  stop();
  failures = 0;
  running = null;
  stopped = false;
}
export const sync = { schedule, runNow };
