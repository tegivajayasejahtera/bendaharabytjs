// Per-user/space IndexedDB store for the v3 offline layer (cache + durable outbox).
// This is a separate database; the legacy per-space ledger DB (db/idb.ts) is left untouched.
import { openDB, type IDBPDatabase } from 'idb';
import type { CacheEntry, OutboxOp } from './types';

export const OFFLINE_DB_NAME = 'bendahara-v3-offline';
export const OFFLINE_DB_VERSION = 1;

export function cacheKeyFor(ctxKey: string, path: string): string {
  return ctxKey + '::' + path;
}

export interface OfflineStore {
  getCache(ctx: string, path: string): Promise<CacheEntry | null>;
  putCache(entry: CacheEntry): Promise<void>;
  deleteCache(ctx: string, path: string): Promise<void>;
  listCache(ctx: string): Promise<CacheEntry[]>;
  listOutbox(ctx: string): Promise<OutboxOp[]>;
  enqueue(op: Omit<OutboxOp, 'seq'>): Promise<OutboxOp>;
  updateOutbox(op: OutboxOp): Promise<void>;
  deleteOutbox(seq: number): Promise<void>;
  getMeta<T = unknown>(key: string): Promise<T | undefined>;
  setMeta(key: string, value: unknown): Promise<void>;
  deleteMeta(key: string): Promise<void>;
  purgeAll(): Promise<void>;
  close(): Promise<void>;
}

type Db = IDBPDatabase<unknown>;

class IdbOfflineStore implements OfflineStore {
  constructor(private db: Db) {}

  async getCache(ctx: string, path: string): Promise<CacheEntry | null> {
    const row = (await this.db.get('cache', cacheKeyFor(ctx, path))) as CacheEntry | undefined;
    return row ?? null;
  }

  async putCache(entry: CacheEntry): Promise<void> {
    await this.db.put('cache', entry);
  }

  async deleteCache(ctx: string, path: string): Promise<void> {
    await this.db.delete('cache', cacheKeyFor(ctx, path));
  }

  async listCache(ctx: string): Promise<CacheEntry[]> {
    const rows = (await this.db.getAllFromIndex('cache', 'ctx', ctx)) as CacheEntry[];
    return rows.sort((a, b) => a.path.localeCompare(b.path));
  }

  async listOutbox(ctx: string): Promise<OutboxOp[]> {
    const rows = (await this.db.getAllFromIndex('outbox', 'ctx', ctx)) as OutboxOp[];
    return rows.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  }

  async enqueue(op: Omit<OutboxOp, 'seq'>): Promise<OutboxOp> {
    const key = await this.db.add('outbox', op);
    return { ...op, seq: Number(key) };
  }

  async updateOutbox(op: OutboxOp): Promise<void> {
    await this.db.put('outbox', op);
  }

  async deleteOutbox(seq: number): Promise<void> {
    await this.db.delete('outbox', seq);
  }

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    const row = (await this.db.get('meta', key)) as { key: string; value: unknown } | undefined;
    return row ? (row.value as T) : undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.put('meta', { key, value });
  }

  async deleteMeta(key: string): Promise<void> {
    await this.db.delete('meta', key);
  }

  async purgeAll(): Promise<void> {
    const tx = this.db.transaction(['cache', 'outbox', 'meta'], 'readwrite');
    await Promise.all([tx.objectStore('cache').clear(), tx.objectStore('outbox').clear(), tx.objectStore('meta').clear()]);
    await tx.done;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class MemoryOfflineStore implements OfflineStore {
  private cache = new Map<string, CacheEntry>();
  private outbox: OutboxOp[] = [];
  private meta = new Map<string, unknown>();
  private nextSeq = 1;

  async getCache(ctx: string, path: string): Promise<CacheEntry | null> {
    return this.cache.get(cacheKeyFor(ctx, path)) ?? null;
  }
  async putCache(entry: CacheEntry): Promise<void> {
    this.cache.set(entry.key, { ...entry });
  }
  async deleteCache(ctx: string, path: string): Promise<void> {
    this.cache.delete(cacheKeyFor(ctx, path));
  }
  async listCache(ctx: string): Promise<CacheEntry[]> {
    return [...this.cache.values()].filter((e) => e.ctx === ctx).sort((a, b) => a.path.localeCompare(b.path));
  }
  async listOutbox(ctx: string): Promise<OutboxOp[]> {
    return this.outbox.filter((o) => o.ctx === ctx).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).map((o) => ({ ...o }));
  }
  async enqueue(op: Omit<OutboxOp, 'seq'>): Promise<OutboxOp> {
    const row = { ...op, seq: this.nextSeq++ };
    this.outbox.push(row);
    return { ...row };
  }
  async updateOutbox(op: OutboxOp): Promise<void> {
    const idx = this.outbox.findIndex((o) => o.seq === op.seq);
    if (idx >= 0) this.outbox[idx] = { ...op };
  }
  async deleteOutbox(seq: number): Promise<void> {
    this.outbox = this.outbox.filter((o) => o.seq !== seq);
  }
  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    return this.meta.get(key) as T | undefined;
  }
  async setMeta(key: string, value: unknown): Promise<void> {
    this.meta.set(key, value);
  }
  async deleteMeta(key: string): Promise<void> {
    this.meta.delete(key);
  }
  async purgeAll(): Promise<void> {
    this.cache.clear();
    this.outbox = [];
    this.meta.clear();
  }
  async close(): Promise<void> {
    /* nothing */
  }
}

let storePromise: Promise<OfflineStore> | null = null;
let currentStore: OfflineStore | null = null;

function openIdb(): Promise<OfflineStore> {
  const request = openDB(OFFLINE_DB_NAME, OFFLINE_DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('cache')) {
        const s = db.createObjectStore('cache', { keyPath: 'key' });
        s.createIndex('ctx', 'ctx');
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const s = db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
        s.createIndex('ctx', 'ctx');
        s.createIndex('id', 'id', { unique: true });
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    },
  });
  return request.then((db) => new IdbOfflineStore(db as Db));
}

export function getOfflineStore(): Promise<OfflineStore> {
  if (storePromise) return storePromise;
  if (typeof indexedDB === 'undefined') {
    currentStore = new MemoryOfflineStore();
    storePromise = Promise.resolve(currentStore);
    return storePromise;
  }
  storePromise = openIdb()
    .catch(() => new MemoryOfflineStore() as OfflineStore)
    .then((store) => {
      currentStore = store;
      return store;
    });
  return storePromise;
}

export function hasOpenOfflineStore(): boolean {
  return currentStore !== null;
}

/** Close and delete the offline database (tests only). */
export async function resetOfflineStoreForTests(): Promise<void> {
  const store = currentStore;
  storePromise = null;
  currentStore = null;
  try { await store?.close(); } catch { /* ignore */ }
  if (typeof indexedDB === 'undefined') return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(OFFLINE_DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}
