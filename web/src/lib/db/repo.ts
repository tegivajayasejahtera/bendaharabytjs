// Single write path (SPEC §6.3): IndexedDB row + outbox op in one transaction, then memory store + sync schedule.
import { uuidv7 } from '$domain/uuid.js';
import { getDb } from './idb';
import { completeRow, wireData } from './normalize';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { syncStatus } from '$lib/sync/status.svelte';
import type { ActivityAction, ActivityKind, EntityName, OutboxOp, Row } from '$lib/api/types';

export interface RepoOp {
  entity: EntityName;
  /** Row id; created (uuidv7) when omitted on save. */
  id?: string;
  /** Fields to write; merged over the existing local row (full row is always sent). */
  data?: Record<string, unknown>;
  delete?: boolean;
  /** For restoring a row whose delete already reached the server: tombstone version. */
  baseVersion?: number;
}

/** One row a batch really wrote, used to build that batch's activity row. */
export interface BatchWrite {
  entity: EntityName;
  id: string;
  kind: 'created' | 'updated' | 'deleted';
}

/** Options for batch(). `audit` defaults to true: every successful user write is logged once. */
export interface BatchOptions {
  /** Set false to write without logging (internal replay/conflict repair, or the audit row itself). */
  audit?: boolean;
  /** Override the generated Indonesian summary (e.g. "Menambah data demo"). */
  summary?: string;
  /** Override the generated activity kind (default: the entity, or 'mixed'). */
  kind?: ActivityKind;
  /** Override the generated action (default: created / updated / deleted / mixed). */
  action?: ActivityAction;
  /** Ids kept per entity in detail. Default 20, so the JSON stays small. */
  maxIds?: number;
}

/** Indonesian noun per entity, for the activity sentence. */
const ACTIVITY_NOUN: Record<EntityName, string> = {
  ledgers: 'buku kas', members: 'anggota', accounts: 'akun', categories: 'kategori', tags: 'tag',
  transactions: 'transaksi', receipts: 'struk', budgets: 'anggaran', recurring: 'tagihan rutin', goals: 'tujuan',
  loans: 'pinjaman', card_statements: 'tagihan kartu', settings: 'pengaturan', activities: 'aktivitas'
};
const ACTIVITY_VERB: Record<ActivityAction, string> = {
  created: 'Menambah', updated: 'Mengubah', deleted: 'Menghapus', mixed: 'Memperbarui'
};
const DETAIL_MAX_IDS = 20;

/** Activity row data for a set of real writes (pure; the Aktivitas page shows summary + detail). */
export function activityFromWrites(writes: BatchWrite[], opts: BatchOptions = {}): {
  kind: ActivityKind; action: ActivityAction; summary: string; detail: Record<string, unknown>; count: number;
} {
  const count = writes.length;
  const entities = [...new Set(writes.map((w) => w.entity))];
  const actions = new Set(writes.map((w) => w.kind));
  const action: ActivityAction = opts.action ?? (actions.size === 1 ? ([...actions][0] as ActivityAction) : 'mixed');
  const kind: ActivityKind = opts.kind ?? (entities.length === 1 ? (entities[0] as ActivityKind) : 'mixed');
  const maxIds = Math.max(1, opts.maxIds ?? DETAIL_MAX_IDS);
  const detail: Record<string, unknown> = {};
  for (const e of entities) {
    const rows = writes.filter((w) => w.entity === e);
    detail[e] = { count: rows.length, ids: rows.slice(0, maxIds).map((r) => r.id) };
  }
  const noun = kind === 'mixed' ? 'data' : (ACTIVITY_NOUN[kind as EntityName] ?? 'aktivitas');
  const verb = ACTIVITY_VERB[action];
  // "Menambah 2 transaksi" / "Mengubah anggaran" (no number when it is a single row).
  const summary = opts.summary ?? (count > 1 ? `${verb} ${count} ${noun}` : `${verb} ${noun}`);
  return { kind, action, summary, detail, count };
}

/** Hooks wired by the sync engine / hydrate (avoids import cycles). */
export const repoHooks: { afterWrite?: (changed: { entity: EntityName; ids: string[] }[]) => void } = {};

/** Versions of tombstones created by applied deletes in this session (needed for 5 s undo after the push). */
export const tombVersions = new Map<string, number>();

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bd-sync') : null;
export function broadcast(msg: unknown) {
  try {
    channel?.postMessage(msg);
  } catch {
    /* ignore */
  }
}
export function onBroadcast(fn: (msg: any) => void) {
  channel?.addEventListener('message', (e) => fn(e.data));
}

type StoreLike = {
  get(k: string): Promise<unknown>;
  put(v: unknown): Promise<unknown>;
  delete(k: unknown): Promise<unknown>;
  add(v: unknown): Promise<unknown>;
  index(name: string): { getAll(k: unknown): Promise<unknown[]> };
};

export async function batch(ops: RepoOp[], opts: BatchOptions = {}): Promise<Row[]> {
  if (!ops.length) return [];
  const db = await getDb();
  const entities = [...new Set(ops.map((o) => o.entity))];
  const tx = db.transaction([...entities, 'outbox'], 'readwrite');
  const outbox = tx.objectStore('outbox') as unknown as StoreLike;
  const now = new Date().toISOString();
  const today = session.today;
  const upserts = new Map<EntityName, Row[]>();
  const removed = new Map<EntityName, string[]>();
  const out: Row[] = [];
  /** Rows this batch really wrote; becomes the single activity row at the end. */
  const writes: BatchWrite[] = [];

  for (const op of ops) {
    const store = tx.objectStore(op.entity) as unknown as StoreLike;
    const id = op.id ?? (op.data?.id as string | undefined) ?? uuidv7();
    const existing = (await store.get(id)) as Row | undefined;
    const all = (await outbox.index('id').getAll(id)) as OutboxOp[];
    const forRow = all.filter((o) => o.entity === op.entity);
    const queued = forRow.find((o) => o.state === 'queued');

    if (op.delete) {
      if (!existing && !queued) continue;
      // rows that never left the device and have no queued op (local receipts) are just dropped
      if (existing && !queued && existing._local && existing.version === 0) {
        await store.delete(id);
        const l = removed.get(op.entity) ?? [];
        l.push(id);
        removed.set(op.entity, l);
        writes.push({ entity: op.entity, id, kind: 'deleted' });
        continue;
      }
      if (queued && queued.base_version === 0 && queued.op === 'upsert') {
        await outbox.delete(queued.seq!);
        await store.delete(id);
      } else if (queued) {
        queued.op = 'delete';
        delete queued.data;
        queued.client_at = now;
        await outbox.put(queued);
        await store.delete(id);
      } else {
        await outbox.add({
          op_id: uuidv7(), entity: op.entity, id, op: 'delete', base_version: existing!.version, client_at: now, state: 'queued', attempts: 0
        } satisfies OutboxOp);
        await store.delete(id);
      }
      const list = removed.get(op.entity) ?? [];
      list.push(id);
      removed.set(op.entity, list);
      writes.push({ entity: op.entity, id, kind: 'deleted' });
      continue;
    }

    const clean = JSON.parse(JSON.stringify(op.data ?? {})) as Record<string, unknown>; // drop reactive proxies / undefined
    const row = completeRow(op.entity, clean, existing, today) as Record<string, any>;
    row.id = id;
    if (!existing) {
      row.ledger_id = row.ledger_id ?? session.ledgerId;
      row.version = 0;
      row.created_at = now;
      row.created_by = session.memberId || null;
      row.deleted_at = null;
    }
    row.updated_at = now;
    row.updated_by = session.memberId || null;
    const wire = wireData(op.entity, row);
    let pending = forRow.length;
    if (queued) {
      queued.data = wire;
      queued.op = 'upsert';
      queued.client_at = now;
      await outbox.put(queued);
    } else {
      await outbox.add({
        op_id: uuidv7(), entity: op.entity, id, op: 'upsert', base_version: existing ? existing.version : (op.baseVersion ?? 0), data: wire, client_at: now,
        state: 'queued', attempts: 0
      } satisfies OutboxOp);
      pending += 1;
    }
    row._pending = pending;
    row._local = !existing && !op.baseVersion ? true : row._local;
    if (existing) row.version = existing.version;
    if (!existing && op.baseVersion) row.version = op.baseVersion;
    await store.put(row);
    const list = upserts.get(op.entity) ?? [];
    list.push(row as Row);
    upserts.set(op.entity, list);
    out.push(row as Row);
    writes.push({ entity: op.entity, id, kind: existing ? 'updated' : op.baseVersion ? 'updated' : 'created' });
  }
  await tx.done;

  const changed: { entity: EntityName; ids: string[] }[] = [];
  for (const e of entities) {
    const u = upserts.get(e) ?? [];
    const r = removed.get(e) ?? [];
    ledger.apply(e, u, r);
    changed.push({ entity: e, ids: [...u.map((x) => x.id), ...r] });
  }
  void refreshQueued();
  broadcast({ type: 'rows', changed });
  repoHooks.afterWrite?.(changed);

  // One activity per successful batch, written through this same path (so it queues/syncs like any row).
  // The activities row itself never audits, which also makes this recursion depth exactly one.
  const audited = writes.filter((w) => w.entity !== 'activities');
  if (opts.audit !== false && audited.length) {
    const a = activityFromWrites(audited, opts);
    await batch([{ entity: 'activities', data: { ...a } as Record<string, unknown> }], { audit: false });
  }
  return out;
}

export async function refreshQueued(): Promise<void> {
  try {
    const db = await getDb();
    // preference writes (settings) are not shown as pending "catatan"
    syncStatus.queued = ((await db.getAll('outbox')) as OutboxOp[]).filter((o) => o.entity !== 'settings').length;
  } catch {
    /* db not open yet */
  }
}

export async function save<R extends Row = Row>(entity: EntityName, data: Record<string, unknown>, opts: BatchOptions = {}): Promise<R> {
  const [row] = await batch([{ entity, id: data.id as string | undefined, data }], opts);
  return row as R;
}

export async function remove(entity: EntityName, id: string, opts: BatchOptions = {}): Promise<void> {
  await batch([{ entity, id, delete: true }], opts);
}

/** Undo of a delete: upsert the previous snapshot on the tombstoned row. */
export async function restore(entity: EntityName, snapshot: Row, opts: BatchOptions = {}): Promise<void> {
  const key = entity + ':' + snapshot.id;
  const baseVersion = tombVersions.get(key) ?? snapshot.version;
  const data: Record<string, unknown> = { ...snapshot };
  await batch([{ entity, id: snapshot.id, data, baseVersion: baseVersion || 1 }], opts);
}

/** IndexedDB + ledger store only, no outbox (local receipts waiting for upload). */
export async function putLocal(entity: EntityName, row: Record<string, unknown>): Promise<void> {
  const db = await getDb();
  const r = { ...row, _local: true } as unknown as Row;
  await db.put(entity, r);
  ledger.apply(entity, [r], []);
  broadcast({ type: 'rows', changed: [{ entity, ids: [r.id] }] });
}

export const repo = { save, remove, batch, restore, putLocal };
