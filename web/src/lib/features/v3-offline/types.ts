// Shared types for the v3 offline cache + durable outbox layer.

export interface OfflineCtx {
  username: string;
  spaceId: string;
  memberId: string;
  /** Per user+space key used for cache/outbox rows. */
  key: string;
}

export interface CacheEntry {
  /** ctx key + '::' + path */
  key: string;
  ctx: string;
  path: string;
  data: unknown;
  updatedAt: string;
}

export interface OpError {
  status: number;
  code: string;
  message: string;
}

export type OutboxStatus = 'queued' | 'failed';

export interface OutboxOp {
  seq?: number;
  id: string;
  ctx: string;
  createdAt: string;
  method: string;
  path: string;
  body?: unknown;
  /** Temp id created locally for this op (create operations). */
  tempId?: string;
  kind: string;
  /** Cached GET paths (or path prefixes) to refresh after this op succeeds. */
  refresh?: string[];
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt?: number;
  lastError?: OpError | null;
}

export interface ResolvedMutation {
  method: string;
  path: string;
  body?: unknown;
  tempId?: string;
}

export interface OfflineCacheApi {
  get(path: string): Promise<unknown | null>;
  set(path: string, data: unknown): Promise<void>;
  update(path: string, fn: (prev: unknown) => unknown): Promise<unknown>;
  delete(path: string): Promise<void>;
}

export interface FailedOpView {
  seq: number;
  kind: string;
  createdAt: string;
  error: OpError | null;
}

export interface OfflineSnapshot {
  online: boolean;
  pending: number;
  failed: number;
  failedOps: FailedOpView[];
  syncing: boolean;
  authPaused: boolean;
  lastCacheAt: string | null;
}

export interface FlushResult {
  processed: number;
  failed: number;
  remaining: number;
  pausedAuth: boolean;
  offline?: boolean;
}
