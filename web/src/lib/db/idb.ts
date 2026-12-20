// IndexedDB layer. One database per (user, space): "bendahara-v3:<username>:<spaceId>".
import { openDB, type IDBPDatabase } from 'idb';
import type { ConflictEntry, EntityName, OutboxOp, RateRow, ReceiptBlob, Row } from '$lib/api/types';
import { SYNC_ENTITIES } from '$lib/api/types';

/** v2: adds the synced `activities` store (migration 004, SPEC amendment A6). The upgrade loop below
 * creates any store missing from an older database, so existing installs keep their rows. */
export const DB_VERSION = 1;
export type BdDb = IDBPDatabase<unknown>;

export const TX_INDEXES = ['date', 'account_id', 'to_account_id', 'category_id', 'recurring_id', 'loan_id', 'goal_id', 'parent_id'] as const;

let current: { name: string; db: Promise<BdDb> } | null = null;

export function dbName(username: string, spaceId: string): string {
  return 'bendahara-v3:' + username + ':' + spaceId;
}

export function openBd(username: string, spaceId: string): Promise<BdDb> {
  const name = dbName(username, spaceId);
  if (current && current.name === name) return current.db;
  if (current) void current.db.then((d) => d.close()).catch(() => {});
  const db = openDB(name, DB_VERSION, {
    upgrade(d) {
      for (const e of SYNC_ENTITIES) {
        if (d.objectStoreNames.contains(e)) continue;
        const s = d.createObjectStore(e, { keyPath: 'id' });
        if (e === 'transactions') for (const ix of TX_INDEXES) s.createIndex(ix, ix);
        if (e === 'receipts') s.createIndex('tx_id', 'tx_id');
      }
      if (!d.objectStoreNames.contains('outbox')) {
        const s = d.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
        s.createIndex('id', 'id');
        s.createIndex('op_id', 'op_id', { unique: true });
      }
      if (!d.objectStoreNames.contains('conflicts')) {
        const s = d.createObjectStore('conflicts', { keyPath: 'op_id' });
        s.createIndex('entity', 'entity');
      }
      if (!d.objectStoreNames.contains('receipt_blobs')) {
        const s = d.createObjectStore('receipt_blobs', { keyPath: 'id' });
        s.createIndex('tx_id', 'tx_id');
        s.createIndex('state', 'state');
      }
      if (!d.objectStoreNames.contains('rates')) {
        const s = d.createObjectStore('rates', { keyPath: ['code', 'date'] });
        s.createIndex('code', 'code');
      }
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    }
  }) as Promise<BdDb>;
  current = { name, db };
  return db;
}

export async function closeBd() {
  if (!current) return;
  const c = current;
  current = null;
  try {
    (await c.db).close();
  } catch {
    /* ignore */
  }
}

/** Current database (throws when boot has not opened one yet). */
export function getDb(): Promise<BdDb> {
  if (!current) throw new Error('database not opened');
  return current.db;
}

// ------------------------------------------------------------------ meta

export async function metaGet<T = unknown>(key: string): Promise<T | undefined> {
  const db = await getDb();
  const row = (await db.get('meta', key)) as { key: string; value: T } | undefined;
  return row?.value;
}

export async function metaSet(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put('meta', { key, value });
}

/** Remove a meta row (used by the form-draft store to discard a draft). */
export async function metaDelete(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('meta', key);
}

// --------------------------------------------------------------- hydration

export async function loadAll(): Promise<{ data: Partial<Record<EntityName, Row[]>>; rates: RateRow[] }> {
  const db = await getDb();
  const data: Partial<Record<EntityName, Row[]>> = {};
  for (const e of SYNC_ENTITIES) data[e] = (await db.getAll(e)) as Row[];
  const rates = (await db.getAll('rates')) as RateRow[];
  return { data, rates };
}

export async function clearEntityStores(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction([...SYNC_ENTITIES, 'meta'], 'readwrite');
  for (const e of SYNC_ENTITIES) await tx.objectStore(e).clear();
  await tx.objectStore('meta').delete('cursor');
  await tx.objectStore('meta').delete('me');
  await tx.objectStore('meta').delete('last_pull_at');
  await tx.done;
}

// ----------------------------------------------------------------- outbox

export async function outboxAll(): Promise<OutboxOp[]> {
  const db = await getDb();
  return (await db.getAll('outbox')) as OutboxOp[];
}

export async function outboxCount(): Promise<number> {
  const db = await getDb();
  return db.count('outbox');
}

// -------------------------------------------------------------- conflicts

export async function conflictsAll(): Promise<ConflictEntry[]> {
  const db = await getDb();
  const rows = (await db.getAll('conflicts')) as ConflictEntry[];
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function conflictPut(c: ConflictEntry): Promise<void> {
  const db = await getDb();
  await db.put('conflicts', c);
}

export async function conflictDelete(opId: string): Promise<void> {
  const db = await getDb();
  await db.delete('conflicts', opId);
}

export async function conflictCount(): Promise<number> {
  const db = await getDb();
  return db.count('conflicts');
}

// --------------------------------------------------------- receipt blobs

export async function putReceiptBlob(b: ReceiptBlob): Promise<void> {
  const db = await getDb();
  await db.put('receipt_blobs', b);
}

export async function getReceiptBlob(id: string): Promise<ReceiptBlob | undefined> {
  const db = await getDb();
  return (await db.get('receipt_blobs', id)) as ReceiptBlob | undefined;
}

export async function receiptBlobsFor(txId: string): Promise<ReceiptBlob[]> {
  const db = await getDb();
  return (await db.getAllFromIndex('receipt_blobs', 'tx_id', txId)) as ReceiptBlob[];
}

export async function receiptBlobsPending(): Promise<ReceiptBlob[]> {
  const db = await getDb();
  return (await db.getAllFromIndex('receipt_blobs', 'state', 'pending')) as ReceiptBlob[];
}

export async function deleteReceiptBlob(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('receipt_blobs', id);
}

// ------------------------------------------------------------------ rates

export async function putRates(rows: RateRow[]): Promise<void> {
  if (!rows.length) return;
  const db = await getDb();
  const tx = db.transaction('rates', 'readwrite');
  for (const r of rows) await tx.store.put(r);
  await tx.done;
}

export async function allRates(): Promise<RateRow[]> {
  const db = await getDb();
  return (await db.getAll('rates')) as RateRow[];
}
