// Offline-first request layer for the Bendahara v3 feature modules.
// - GET: network-first, cached per user+space, fallback to cache when offline/transient.
// - Mutations: optimistic cache update + durable FIFO outbox, flushed when online.
// - Cache and outbox live in a dedicated IndexedDB database, keyed by username+spaceId.
import { api, ApiError, type ApiOptions } from '$lib/api/client';
import { currentOfflineCtx } from './context';
import {
  backoffMs, classifyStatus, extractCreatedId, hasTempRef, matchesPrefix, newOpId, opChanged,
  remapOp, remapPath, remapValue, sortOps,
} from './queue';
import { asObj, assetSummary, investSummary, listItems } from './optimistic';
import { cacheKeyFor, getOfflineStore, resetOfflineStoreForTests, type OfflineStore } from './store';
import type {
  FailedOpView, FlushResult, OfflineCacheApi, OfflineSnapshot, OutboxOp, ResolvedMutation,
} from './types';

const OFFLINE_ONLY_MSG = 'Fitur ini membutuhkan koneksi internet.';
const NO_CACHE_MSG = 'Tidak ada koneksi. Data ini belum dimuat di perangkat ini.';

const idMaps = new Map<string, Record<string, string>>();
const pausedAuth = new Set<string>();
let epoch = 0;
let flushing: Promise<FlushResult> | null = null;
let rerunFlush = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let listenersBound = false;
let onlineHandler: (() => void) | null = null;
let offlineHandler: (() => void) | null = null;
let wipeHandler: ((e: Event) => void) | null = null;

const nowIso = (): string => new Date().toISOString();

export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function isTransientErr(e: unknown): boolean {
  return classifyStatus(e instanceof ApiError ? e.status : 0) === 'transient';
}

function toOpError(e: unknown): { status: number; code: string; message: string } {
  if (e instanceof ApiError) return { status: e.status, code: e.code, message: e.message };
  if (e instanceof Error) return { status: 0, code: e.name || 'error', message: e.message };
  return { status: 0, code: 'error', message: String(e) };
}

function offlineOnlyError(message?: string): ApiError {
  return new ApiError(0, 'offline_only', message || OFFLINE_ONLY_MSG);
}

function isCacheablePath(path: string): boolean {
  return !/^\/(auth|backup|export|import|sync|me|rates|notifications|receipts|scan)(\/|\?|$)/.test(path);
}

// ---------------------------------------------------------------- status snapshot

const listeners = new Set<(s: OfflineSnapshot) => void>();
let snapshot: OfflineSnapshot = {
  online: true, pending: 0, failed: 0, failedOps: [], syncing: false, authPaused: false, lastCacheAt: null,
};

export function getOfflineSnapshot(): OfflineSnapshot {
  return snapshot;
}

export function subscribeOfflineStatus(fn: (s: OfflineSnapshot) => void): () => void {
  listeners.add(fn);
  try { fn(snapshot); } catch { /* ignore */ }
  return () => { listeners.delete(fn); };
}

function setSnapshot(next: OfflineSnapshot): void {
  snapshot = next;
  for (const fn of [...listeners]) {
    try { fn(snapshot); } catch { /* ignore */ }
  }
}

export async function refreshOfflineStatus(): Promise<OfflineSnapshot> {
  const online = isOnline();
  const ctx = currentOfflineCtx();
  let pending = 0;
  let failed = 0;
  const failedOps: FailedOpView[] = [];
  let authPaused = false;
  let lastCacheAt: string | null = null;
  if (ctx) {
    try {
      const store = await getOfflineStore();
      const ops = sortOps(await store.listOutbox(ctx.key));
      for (const op of ops) {
        if (op.status === 'failed') {
          failed += 1;
          failedOps.push({ seq: op.seq ?? 0, kind: op.kind, createdAt: op.createdAt, error: op.lastError ?? null });
        } else if (op.status === 'queued') pending += 1;
      }
      authPaused = pausedAuth.has(ctx.key);
      lastCacheAt = (await store.getMeta<string>('cacheAt:' + ctx.key)) ?? null;
    } catch { /* storage unavailable */ }
  }
  setSnapshot({ online, pending, failed, failedOps, syncing: flushing !== null, authPaused, lastCacheAt });
  return snapshot;
}

// ---------------------------------------------------------------- cache helpers

async function writeCache(store: OfflineStore, ctx: { key: string }, path: string, data: unknown): Promise<void> {
  if (data === undefined) return;
  const at = nowIso();
  await store.putCache({ key: cacheKeyFor(ctx.key, path), ctx: ctx.key, path, data, updatedAt: at });
  await store.setMeta('cacheAt:' + ctx.key, at);
}

function makeCacheApi(store: OfflineStore, ctx: { key: string }): OfflineCacheApi {
  const get = async (path: string): Promise<unknown | null> => {
    const entry = await store.getCache(ctx.key, path);
    return entry ? entry.data : null;
  };
  const set = async (path: string, data: unknown): Promise<void> => {
    await writeCache(store, ctx, path, data);
  };
  const update = async (path: string, fn: (prev: unknown) => unknown): Promise<unknown> => {
    const next = await fn(await get(path));
    await set(path, next);
    return next;
  };
  const del = async (path: string): Promise<void> => {
    await store.deleteCache(ctx.key, path);
  };
  return { get, set, update, delete: del };
}

// ---------------------------------------------------------------- temp id map

async function loadIdMap(store: OfflineStore, ctx: { key: string }): Promise<Record<string, string>> {
  const cached = idMaps.get(ctx.key);
  if (cached) return cached;
  const raw = await store.getMeta<Record<string, string>>('idmap:' + ctx.key).catch(() => undefined);
  const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  idMaps.set(ctx.key, map);
  return map;
}

async function applyIdMap(store: OfflineStore, ctx: { key: string }, added: Record<string, string>): Promise<void> {
  const metaKey = 'idmap:' + ctx.key;
  const current = (await store.getMeta<Record<string, string>>(metaKey)) ?? {};
  const map = { ...current, ...added };
  idMaps.set(ctx.key, map);
  await store.setMeta(metaKey, map);
  const keys = Object.keys(added);
  const entries = await store.listCache(ctx.key);
  for (const entry of entries) {
    const nextPath = remapPath(entry.path, added);
    let data = entry.data;
    let raw = '';
    try { raw = JSON.stringify(data ?? null); } catch { raw = ''; }
    if (keys.some((k) => raw.includes(k))) data = remapValue(data, added);
    if (nextPath !== entry.path) {
      await store.deleteCache(ctx.key, entry.path);
      await store.putCache({ ...entry, key: cacheKeyFor(ctx.key, nextPath), path: nextPath, data });
    } else if (data !== entry.data) {
      await store.putCache({ ...entry, data });
    }
  }
  const ops = await store.listOutbox(ctx.key);
  for (const op of ops) {
    const next = remapOp(op, added);
    if (opChanged(op, next)) await store.updateOutbox(next);
  }
}

// ---------------------------------------------------------------- GET

export async function offlineGet<T>(path: string, opts: { timeoutMs?: number } = {}): Promise<T> {
  ensureStarted();
  const ctx = currentOfflineCtx();
  if (!ctx || !isCacheablePath(path)) return api<T>(path, { timeoutMs: opts.timeoutMs });
  const store = await getOfflineStore();
  if (isOnline()) {
    try {
      const data = await api<T>(path, { timeoutMs: opts.timeoutMs });
      try { await writeCache(store, ctx, path, data); } catch { /* best effort */ }
      return data;
    } catch (e) {
      if (isTransientErr(e)) {
        const cached = await store.getCache(ctx.key, path).catch(() => null);
        if (cached) {
          void refreshOfflineStatus();
          return cached.data as T;
        }
      }
      throw e;
    }
  }
  const cached = await store.getCache(ctx.key, path).catch(() => null);
  if (cached) {
    void refreshOfflineStatus();
    return cached.data as T;
  }
  throw new ApiError(0, 'offline_no_cache', NO_CACHE_MSG);
}

// ---------------------------------------------------------------- mutations / outbox

export interface OfflineMutationOptions<T> {
  method?: string;
  path: string;
  body?: unknown;
  kind: string;
  tempId?: string;
  refresh?: string[];
  timeoutMs?: number;
  optimistic?: (cache: OfflineCacheApi, input: ResolvedMutation, server: unknown | undefined) => Promise<T> | T;
}

export async function offlineMutate<T>(opts: OfflineMutationOptions<T>): Promise<T> {
  ensureStarted();
  const method = (opts.method ?? 'POST').toUpperCase();
  const ctx = currentOfflineCtx();
  if (!ctx) return api<T>(opts.path, { method, body: opts.body, timeoutMs: opts.timeoutMs });
  const store = await getOfflineStore();
  const idMap = await loadIdMap(store, ctx);
  const path = remapPath(opts.path, idMap);
  const body = remapValue(opts.body, idMap);
  const input: ResolvedMutation = { method, path, body, tempId: opts.tempId };
  let queuedBehind = false;
  let networkFailed = false;
  if (isOnline()) {
    const ops = await store.listOutbox(ctx.key).catch(() => [] as OutboxOp[]);
    if (ops.length > 0) {
      queuedBehind = true;
    } else {
      try {
        const res = await api<T>(path, { method, body, timeoutMs: opts.timeoutMs });
        if (opts.optimistic && opts.refresh && opts.refresh.length) {
          try {
            const entries = await store.listCache(ctx.key);
            const touched = entries.some((entry) => opts.refresh!.some((p) => matchesPrefix(entry.path, p)));
            if (touched) await opts.optimistic(makeCacheApi(store, ctx), input, res);
          } catch { /* cache refresh is best effort */ }
        }
        return res;
      } catch (e) {
        if (e instanceof ApiError && e.status === 0) networkFailed = true;
        else throw e;
      }
    }
  }
  // Persist the queued op before touching cached data so a crash/reload never loses it.
  await store.enqueue({
    id: newOpId(),
    ctx: ctx.key,
    createdAt: nowIso(),
    method,
    path,
    body,
    tempId: opts.tempId,
    kind: opts.kind,
    refresh: opts.refresh ?? [],
    status: 'queued',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
  });
  let result: T;
  try {
    result = opts.optimistic ? await opts.optimistic(makeCacheApi(store, ctx), input, undefined) : (undefined as T);
  } catch (e) {
    await refreshOfflineStatus().catch(() => undefined);
    throw e;
  }
  await refreshOfflineStatus().catch(() => undefined);
  if (isOnline()) {
    if (networkFailed) scheduleRetryAt(Date.now() + backoffMs(1));
    else if (queuedBehind) kickFlush();
    else scheduleRetryAt(Date.now() + backoffMs(1));
  }
  return result;
}

export async function onlineOnly<T = unknown>(path: string, opts: ApiOptions = {}, message?: string): Promise<T> {
  ensureStarted();
  if (!isOnline()) throw offlineOnlyError(message);
  const ctx = currentOfflineCtx();
  let reqPath = path;
  const reqOpts: ApiOptions = { ...opts };
  if (ctx) {
    try {
      const map = await loadIdMap(await getOfflineStore(), ctx);
      reqPath = remapPath(path, map);
      if (opts.body !== undefined) reqOpts.body = remapValue(opts.body, map);
    } catch { /* best effort */ }
  }
  try {
    return await api<T>(reqPath, reqOpts);
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) throw offlineOnlyError(message);
    throw e;
  }
}

// ---------------------------------------------------------------- flush / refresh

async function refreshCachedResources(store: OfflineStore, ctx: { key: string }, prefixes: string[]): Promise<void> {
  if (!prefixes.length) return;
  const entries = (await store.listCache(ctx.key)).filter((entry) => prefixes.some((p) => matchesPrefix(entry.path, p)));
  for (const entry of entries) {
    try {
      const fresh = await api<unknown>(entry.path);
      const at = nowIso();
      await store.putCache({ ...entry, data: fresh, updatedAt: at });
      await store.setMeta('cacheAt:' + ctx.key, at);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        await store.deleteCache(ctx.key, entry.path);
        continue;
      }
      if (e instanceof ApiError && (e.status === 401 || isTransientErr(e))) throw e;
      /* other client errors: keep cached data untouched */
    }
  }
}

async function addDirty(store: OfflineStore, ctxKey: string, prefixes: string[]): Promise<void> {
  if (!prefixes.length) return;
  const key = 'dirty:' + ctxKey;
  const prev = (await store.getMeta<string[]>(key)) ?? [];
  const merged = Array.from(new Set([...(Array.isArray(prev) ? prev : []), ...prefixes]));
  await store.setMeta(key, merged);
}

async function drainDirty(store: OfflineStore, ctx: { key: string }): Promise<void> {
  const key = 'dirty:' + ctx.key;
  const raw = await store.getMeta<string[]>(key);
  const prefixes = Array.isArray(raw) ? raw : [];
  if (!prefixes.length) return;
  await refreshCachedResources(store, ctx, prefixes);
  await store.deleteMeta(key);
}

function emptyFlush(): FlushResult {
  return { processed: 0, failed: 0, remaining: 0, pausedAuth: false };
}

export function flushOutbox(): Promise<FlushResult> {
  if (flushing) {
    rerunFlush = true;
    return flushing;
  }
  const run = (async (): Promise<FlushResult> => {
    await refreshOfflineStatus().catch(() => undefined);
    try {
      return await runWithLock();
    } finally {
      flushing = null;
      await refreshOfflineStatus().catch(() => undefined);
      if (rerunFlush) {
        rerunFlush = false;
        void Promise.resolve().then(() => flushOutbox().catch(() => undefined));
      }
    }
  })();
  flushing = run;
  void refreshOfflineStatus().catch(() => undefined);
  return run;
}

async function runWithLock(): Promise<FlushResult> {
  const locks = typeof navigator !== 'undefined'
    ? (navigator as unknown as { locks?: { request: (name: string, opts: unknown, cb: (lock: unknown) => Promise<void>) => Promise<void> } }).locks
    : undefined;
  if (locks && typeof locks.request === 'function') {
    let out: FlushResult = emptyFlush();
    await locks.request('bd-v3-offline-flush', { ifAvailable: true }, async (lock: unknown) => {
      if (!lock) return;
      out = await runFlushUnlocked();
    });
    return out;
  }
  return runFlushUnlocked();
}

async function countOutbox(store: OfflineStore, ctxKey: string): Promise<number> {
  try { return (await store.listOutbox(ctxKey)).length; } catch { return 0; }
}

async function runFlushUnlocked(): Promise<FlushResult> {
  const myEpoch = epoch;
  const ctx = currentOfflineCtx();
  if (!ctx) return emptyFlush();
  const store = await getOfflineStore();
  if (!isOnline()) {
    const remaining = await countOutbox(store, ctx.key);
    return { processed: 0, failed: 0, remaining, pausedAuth: pausedAuth.has(ctx.key), offline: true };
  }
  if (pausedAuth.has(ctx.key)) {
    const remaining = await countOutbox(store, ctx.key);
    return { processed: 0, failed: 0, remaining, pausedAuth: true };
  }
  let processed = 0;
  let failed = 0;
  while (myEpoch === epoch) {
    const ops = sortOps(await store.listOutbox(ctx.key));
    if (!ops.length) break;
    const head = ops[0];
    if (head.status !== 'queued') break;
    if (head.nextAttemptAt && head.nextAttemptAt > Date.now()) {
      scheduleRetryAt(head.nextAttemptAt);
      break;
    }
    const idMap = await loadIdMap(store, ctx);
    const reqPath = remapPath(head.path, idMap);
    const reqBody = remapValue(head.body, idMap);
    let raw: unknown;
    try {
      raw = await api<unknown>(reqPath, { method: head.method, body: reqBody });
    } catch (e) {
      if (myEpoch !== epoch) return { processed, failed, remaining: 0, pausedAuth: false };
      const status = e instanceof ApiError ? e.status : 0;
      const cls = classifyStatus(status);
      if (cls === 'auth') {
        pausedAuth.add(ctx.key);
        break;
      }
      if (cls === 'transient') {
        const attempts = (head.attempts || 0) + 1;
        const nextAttemptAt = Date.now() + backoffMs(attempts);
        await store.updateOutbox({ ...head, attempts, nextAttemptAt, lastError: toOpError(e) });
        scheduleRetryAt(nextAttemptAt);
        break;
      }
      await store.updateOutbox({ ...head, status: 'failed', attempts: (head.attempts || 0) + 1, lastError: toOpError(e) });
      failed += 1;
      break;
    }
    if (myEpoch !== epoch) return { processed, failed, remaining: 0, pausedAuth: false };
    if (head.tempId) {
      const realId = extractCreatedId(raw);
      if (realId && realId !== head.tempId) await applyIdMap(store, ctx, { [head.tempId]: realId });
    }
    await store.deleteOutbox(head.seq!);
    processed += 1;
    if (myEpoch !== epoch) return { processed, failed, remaining: 0, pausedAuth: false };
    try {
      const freshMap = await loadIdMap(store, ctx);
      const prefixes = (head.refresh ?? []).map((p) => remapPath(p, freshMap));
      await refreshCachedResources(store, ctx, prefixes);
    } catch (re) {
      if (myEpoch !== epoch) return { processed, failed, remaining: 0, pausedAuth: false };
      if (re instanceof ApiError && re.status === 401) {
        pausedAuth.add(ctx.key);
        break;
      }
      if (isTransientErr(re)) {
        const rest = sortOps(await store.listOutbox(ctx.key)).filter((o) => o.status === 'queued');
        if (rest.length) {
          const next = rest[0];
          const attempts = (next.attempts || 0) + 1;
          const nextAttemptAt = Date.now() + backoffMs(attempts);
          await store.updateOutbox({ ...next, attempts, nextAttemptAt, lastError: toOpError(re) });
          scheduleRetryAt(nextAttemptAt);
        } else {
          scheduleRetryAt(Date.now() + backoffMs(1));
        }
        break;
      }
      /* non-fatal refresh error: leave optimistic cache to be fixed by the next online GET */
    }
  }
  if (myEpoch === epoch && isOnline() && !pausedAuth.has(ctx.key)) {
    const leftover = await store.listOutbox(ctx.key);
    if (leftover.length === 0) {
      try { await drainDirty(store, ctx); } catch { /* keep dirty for the next flush */ }
    }
  }
  const remaining = await countOutbox(store, ctx.key);
  await refreshOfflineStatus().catch(() => undefined);
  return { processed, failed, remaining, pausedAuth: pausedAuth.has(ctx.key) };
}

// ---------------------------------------------------------------- retry / discard

export async function retryOp(seq: number): Promise<FlushResult> {
  const ctx = currentOfflineCtx();
  if (!ctx) return emptyFlush();
  const store = await getOfflineStore();
  const ops = await store.listOutbox(ctx.key);
  const target = ops.find((o) => o.seq === seq);
  if (target && target.status === 'failed') {
    await store.updateOutbox({ ...target, status: 'queued', attempts: 0, nextAttemptAt: 0, lastError: null });
  }
  pausedAuth.delete(ctx.key);
  await refreshOfflineStatus().catch(() => undefined);
  if (!isOnline()) {
    return { processed: 0, failed: 0, remaining: await countOutbox(store, ctx.key), pausedAuth: false, offline: true };
  }
  return flushOutbox();
}

export async function retryFailedOps(): Promise<FlushResult> {
  const ctx = currentOfflineCtx();
  if (!ctx) return emptyFlush();
  const store = await getOfflineStore();
  const ops = await store.listOutbox(ctx.key);
  for (const op of ops) {
    if (op.status === 'failed') await store.updateOutbox({ ...op, status: 'queued', attempts: 0, nextAttemptAt: 0, lastError: null });
  }
  pausedAuth.delete(ctx.key);
  await refreshOfflineStatus().catch(() => undefined);
  if (!isOnline()) {
    return { processed: 0, failed: 0, remaining: await countOutbox(store, ctx.key), pausedAuth: false, offline: true };
  }
  return flushOutbox();
}

/** Manual retry button: clear auth pause/backoff and requeue failed ops, then flush. */
export async function manualRetry(): Promise<FlushResult> {
  const ctx = currentOfflineCtx();
  if (!ctx) return emptyFlush();
  const store = await getOfflineStore();
  const ops = await store.listOutbox(ctx.key);
  for (const op of ops) {
    const failed = op.status === 'failed';
    if (failed || (op.status === 'queued' && op.nextAttemptAt)) {
      await store.updateOutbox({
        ...op,
        status: 'queued',
        attempts: failed ? 0 : op.attempts,
        nextAttemptAt: 0,
        lastError: failed ? null : op.lastError,
      });
    }
  }
  pausedAuth.delete(ctx.key);
  clearRetryTimer();
  await refreshOfflineStatus().catch(() => undefined);
  if (!isOnline()) {
    return { processed: 0, failed: 0, remaining: await countOutbox(store, ctx.key), pausedAuth: false, offline: true };
  }
  return flushOutbox();
}

function removeTempFromData(data: unknown, tempId: string, path: string): unknown | null {
  if (Array.isArray(data)) {
    return data.filter((x) => !(x && typeof x === 'object' && (x as Record<string, unknown>).id === tempId));
  }
  const base = asObj(data);
  if (!Array.isArray(base.items)) return null;
  const items = listItems(base).filter((x) => x.id !== tempId);
  const next: Record<string, unknown> = { ...base, items };
  if (path === '/assets') next.summary = assetSummary(items);
  if (path === '/investments') {
    next.summary = investSummary(items, base.summary, { total: 0, monthly: 0 });
    next.targets = asObj(base.targets);
  }
  return next;
}

async function removeTempIdFromCache(store: OfflineStore, ctx: { key: string }, tempId: string, prefixes: string[]): Promise<void> {
  const entries = await store.listCache(ctx.key);
  for (const entry of entries) {
    if (entry.path.includes(tempId)) {
      await store.deleteCache(ctx.key, entry.path);
      continue;
    }
    if (prefixes.length && !prefixes.some((p) => matchesPrefix(entry.path, p))) continue;
    let raw = '';
    try { raw = JSON.stringify(entry.data ?? null); } catch { raw = ''; }
    if (!raw.includes(tempId)) continue;
    const next = removeTempFromData(entry.data, tempId, entry.path);
    if (next !== null) await store.putCache({ ...entry, data: next });
  }
}

export async function discardOp(seq: number): Promise<void> {
  const ctx = currentOfflineCtx();
  if (!ctx) return;
  const store = await getOfflineStore();
  const ops = await store.listOutbox(ctx.key);
  const target = ops.find((o) => o.seq === seq);
  if (!target) { await refreshOfflineStatus().catch(() => undefined); return; }
  const removeSeqs = new Set<number>([seq]);
  if (target.tempId) {
    for (const op of ops) {
      if (op.seq !== seq && op.seq !== undefined && hasTempRef(op, target.tempId)) removeSeqs.add(op.seq);
    }
  }
  for (const s of removeSeqs) await store.deleteOutbox(s);
  if (target.tempId) await removeTempIdFromCache(store, ctx, target.tempId, target.refresh ?? []);
  if (target.refresh && target.refresh.length) {
    await addDirty(store, ctx.key, target.refresh);
    const remaining = await store.listOutbox(ctx.key);
    if (isOnline() && remaining.length === 0) {
      try { await drainDirty(store, ctx); } catch { /* keep dirty for the next flush */ }
    }
  }
  await refreshOfflineStatus().catch(() => undefined);
  if (isOnline()) kickFlush();
}

// ---------------------------------------------------------------- purge / lifecycle

/** Remove all cached v3 module data and queued ops for every user/space on this device. */
export async function purgeAllOfflineData(_reason = 'purge'): Promise<void> {
  epoch += 1;
  pausedAuth.clear();
  idMaps.clear();
  clearRetryTimer();
  try {
    const store = await getOfflineStore();
    await store.purgeAll();
  } catch { /* storage unavailable */ }
  setSnapshot({
    online: isOnline(), pending: 0, failed: 0, failedOps: [], syncing: flushing !== null, authPaused: false, lastCacheAt: null,
  });
}

function clearRetryTimer(): void {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
}

function scheduleRetryAt(ts: number): void {
  if (typeof window === 'undefined') return;
  clearRetryTimer();
  const delay = Math.max(50, ts - Date.now());
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (isOnline()) kickFlush();
  }, delay);
  const anyTimer = retryTimer as unknown as { unref?: () => void };
  anyTimer?.unref?.();
}

function kickFlush(): void {
  if (!isOnline()) return;
  void flushOutbox().catch(() => undefined);
}

async function handleOnline(): Promise<void> {
  const ctx = currentOfflineCtx();
  if (ctx) {
    try {
      const store = await getOfflineStore();
      const ops = await store.listOutbox(ctx.key);
      for (const op of ops) {
        if (op.status === 'queued' && op.nextAttemptAt) await store.updateOutbox({ ...op, nextAttemptAt: 0 });
      }
    } catch { /* ignore */ }
  }
  clearRetryTimer();
  await refreshOfflineStatus().catch(() => undefined);
  if (isOnline()) kickFlush();
}

function ensureStarted(): void {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;
  onlineHandler = () => { void handleOnline(); };
  offlineHandler = () => { void refreshOfflineStatus(); };
  wipeHandler = () => { void purgeAllOfflineData('local-wipe'); };
  window.addEventListener('online', onlineHandler);
  window.addEventListener('offline', offlineHandler);
  window.addEventListener('bd:local-wipe', wipeHandler as EventListener);
  periodicTimer = setInterval(() => {
    if (isOnline() && currentOfflineCtx() && !flushing) kickFlush();
  }, 15000);
  const anyTimer = periodicTimer as unknown as { unref?: () => void };
  anyTimer?.unref?.();
  void refreshOfflineStatus();
  if (isOnline()) kickFlush();
}

function detachListeners(): void {
  if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
  if (!listenersBound || typeof window === 'undefined') { listenersBound = false; return; }
  if (onlineHandler) window.removeEventListener('online', onlineHandler);
  if (offlineHandler) window.removeEventListener('offline', offlineHandler);
  if (wipeHandler) window.removeEventListener('bd:local-wipe', wipeHandler as EventListener);
  onlineHandler = null; offlineHandler = null; wipeHandler = null;
  listenersBound = false;
}

/** Start listening + flush pending work now (app start/ready, after a space switch). */
export function startOfflineSync(): void {
  ensureStarted();
  void refreshOfflineStatus().catch(() => undefined);
  if (isOnline()) kickFlush();
}

/** Called after authentication is confirmed: clear the 401 pause and drain the queue. */
export function resumeOfflineSync(): void {
  ensureStarted();
  pausedAuth.clear();
  clearRetryTimer();
  void refreshOfflineStatus().catch(() => undefined);
  if (isOnline()) kickFlush();
}

// ---------------------------------------------------------------- test helpers

export async function resetOfflineForTests(): Promise<void> {
  epoch += 1;
  detachListeners();
  pausedAuth.clear();
  idMaps.clear();
  clearRetryTimer();
  flushing = null;
  rerunFlush = false;
  await resetOfflineStoreForTests();
  setSnapshot({ online: isOnline(), pending: 0, failed: 0, failedOps: [], syncing: false, authPaused: false, lastCacheAt: null });
}

/** Simulates a page reload: drops in-memory state while keeping IndexedDB cache/outbox. */
export function simulateReloadForTests(): void {
  idMaps.clear();
  pausedAuth.clear();
  clearRetryTimer();
  epoch += 1;
}
