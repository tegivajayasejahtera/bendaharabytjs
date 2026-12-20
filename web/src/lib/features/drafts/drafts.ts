// In-progress form drafts (feedback 11, 2026-12-12): whatever is typed in a sheet or a page form
// is written to IndexedDB (`meta.draft:<key>`) so a reload, a crash, or the OS killing the PWA
// resumes exactly where the member stopped instead of starting over with an empty form.
import { getDb, metaDelete, metaGet, metaSet } from '$lib/db/idb';

const PREFIX = 'draft:';
/** Typing is debounced; pagehide/visibilitychange flush the pending snapshot (best effort). */
const DEBOUNCE_MS = 300;

export interface DraftEnvelope<T> {
  /** ISO timestamp of the last write. */
  saved_at: string;
  value: T;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const pending = new Map<string, unknown>();
let installed = false;

const storeKey = (name: string) => PREFIX + name;

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const flush = () => void flushDrafts();
  // pagehide fires on reload, back/forward navigation and (iOS) before the PWA is killed;
  // visibilitychange covers a backgrounded tab that may never come back.
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

/** Stored draft, or null when there is nothing to resume. */
export async function readDraft<T>(name: string): Promise<DraftEnvelope<T> | null> {
  try {
    const row = await metaGet<DraftEnvelope<T> | null>(storeKey(name));
    return row && row.value != null ? row : null;
  } catch {
    // Database not opened yet (first boot) or unavailable: nothing to resume.
    return null;
  }
}

/**
 * Queue a snapshot of the form. Repeated calls coalesce into one write.
 * `debounceMs` lets a form that must survive an immediate reload flush sooner than the default
 * (the setup wizard writes after ~120 ms; everything else keeps 300 ms).
 */
export function writeDraft<T>(name: string, value: T, debounceMs: number = DEBOUNCE_MS): void {
  install();
  pending.set(name, value);
  const t = timers.get(name);
  if (t) clearTimeout(t);
  timers.set(
    name,
    setTimeout(() => {
      timers.delete(name);
      void persist(name);
    }, debounceMs)
  );
}

async function persist(name: string): Promise<void> {
  if (!pending.has(name)) return;
  const value = pending.get(name);
  pending.delete(name);
  const envelope: DraftEnvelope<unknown> = { saved_at: new Date().toISOString(), value };
  try {
    await metaSet(storeKey(name), envelope);
  } catch {
    // The database was closed while the page was going away; the next change rewrites it.
  }
}

/** Drop the draft: after a successful save or when the member starts over. */
export function clearDraft(name: string): void {
  const t = timers.get(name);
  if (t) clearTimeout(t);
  timers.delete(name);
  pending.delete(name);
  void metaDelete(storeKey(name)).catch(() => {
    /* database not open */
  });
}

/** Write every queued draft now (page hide, dialog close, before a deliberate reload). */
export async function flushDrafts(): Promise<void> {
  await Promise.all([...pending.keys()].map((name) => persist(name)));
}

/** True when a stored draft exists; used to decide whether a sheet reopens on boot. */
export async function hasDraft(name: string): Promise<boolean> {
  return (await readDraft(name)) !== null;
}

/**
 * True when any form draft is stored or still queued. The PWA update flow must not auto-reload
 * the page while the member has a half-filled form open (feedback 11, 2026-12-12).
 */
export async function hasAnyDraft(): Promise<boolean> {
  if (pending.size > 0) return true;
  try {
    const db = await getDb();
    const keys = await db.getAllKeys('meta');
    return keys.some((k) => typeof k === 'string' && k.startsWith(PREFIX));
  } catch {
    // Database not open yet: nothing can be lost by reloading.
    return false;
  }
}
