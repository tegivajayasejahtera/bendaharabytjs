// Pure queue helpers: temp ids, id remapping, retry classification and backoff.
import type { OutboxOp } from './types';

export type FlushClass = 'auth' | 'transient' | 'failed';

let localSeq = 0;

export function newLocalId(prefix: string): string {
  let rnd: string;
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') rnd = c.randomUUID();
  else {
    localSeq += 1;
    rnd = Date.now().toString(36) + '-' + localSeq.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  return prefix + rnd;
}

/** Locally minted id for optimistic creates; never collides with server uuidv7 ids. */
export function tempIdFor(kind: string): string {
  return 'tmp-' + (kind || 'item') + '-' + newLocalId('');
}

export function newOpId(): string {
  return newLocalId('op-');
}

export function sortOps(ops: OutboxOp[]): OutboxOp[] {
  return ops.slice().sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}

export function classifyStatus(status: number | null | undefined): FlushClass {
  if (status === 401) return 'auth';
  if (!status || status === 0 || status === 408 || status === 429 || status >= 500) return 'transient';
  return 'failed';
}

/** 1s, 2s, 4s, ... capped at 5 minutes. */
export function backoffMs(attempts: number): number {
  const n = Math.max(1, Math.floor(Number(attempts) || 1));
  return Math.min(1000 * 2 ** (n - 1), 300000);
}

/** Replace temp ids appearing anywhere in a path string. */
export function remapPath(path: string, idMap: Record<string, string>): string {
  let out = path;
  for (const from of Object.keys(idMap)) {
    if (!from) continue;
    const to = idMap[from];
    if (to && out.includes(from)) out = out.split(from).join(to);
  }
  return out;
}

/** Replace exact temp-id strings in JSON-like values (object keys stay untouched). */
export function remapValue<T>(value: T, idMap: Record<string, string>): T {
  if (!value || !Object.keys(idMap).length) return value;
  if (typeof value === 'string') return (idMap[value] ?? value) as T;
  if (Array.isArray(value)) return value.map((v) => remapValue(v, idMap)) as T;
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = remapValue(v, idMap);
    return out as T;
  }
  return value;
}

export function remapOp(op: OutboxOp, idMap: Record<string, string>): OutboxOp {
  if (!Object.keys(idMap).length) return op;
  return {
    ...op,
    path: remapPath(op.path, idMap),
    body: remapValue(op.body, idMap),
    refresh: op.refresh ? op.refresh.map((p) => remapPath(p, idMap)) : op.refresh,
  };
}

export function opChanged(a: OutboxOp, b: OutboxOp): boolean {
  return a.path !== b.path || JSON.stringify(a.body) !== JSON.stringify(b.body) || JSON.stringify(a.refresh) !== JSON.stringify(b.refresh);
}

export function hasTempRef(op: OutboxOp, tempId: string): boolean {
  if (!tempId) return false;
  if (op.path.includes(tempId)) return true;
  if (op.refresh && op.refresh.some((p) => p.includes(tempId))) return true;
  try {
    return JSON.stringify(op.body ?? null).includes(tempId);
  } catch {
    return false;
  }
}

/** Pull a server-assigned id out of the create responses used by the v3 modules. */
export function extractCreatedId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  for (const key of ['item', 'investment', 'trade', 'transaction', 'space']) {
    const child = obj[key];
    if (child && typeof child === 'object') {
      const id = (child as Record<string, unknown>).id;
      if (typeof id === 'string' && id) return id;
    }
  }
  if (typeof obj.id === 'string' && obj.id) return obj.id;
  return undefined;
}

export function matchesPrefix(path: string, prefix: string): boolean {
  if (!prefix) return false;
  if (path === prefix) return true;
  if (prefix.endsWith('?')) return path.startsWith(prefix);
  return path.startsWith(prefix + '?') || path.startsWith(prefix + '/');
}
