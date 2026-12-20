// Snapshot rules for form drafts (feedback 11, 2026-12-12): every sheet/page form mirrors the
// fields the member typed into a draft, so a reload, a crash or the OS killing the PWA resumes
// the work instead of starting over. Kept framework-free next to the store so the rules stay
// unit-testable (`tests/unit/features.drafts.test.ts`).
import { clearDraft, readDraft, writeDraft } from './drafts';

/** A draft older than this is stale: dropping it surprises the member less than resuming it. */
export const DRAFT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Flat form state: one key per controlled field. */
export type FormSnapshot = Record<string, unknown>;

/** Draft key for a form: `<kind>:baru` when creating, `<kind>:<id>` when editing. */
export function draftKey(kind: string, id?: string | null): string {
  return kind + ':' + (id || 'baru');
}

/** True when the snapshot was stored longer ago than the resume window (or has no usable date). */
export function isDraftExpired(savedAt: string | null | undefined, now: number = Date.now()): boolean {
  if (!savedAt) return true;
  const at = Date.parse(savedAt);
  return Number.isNaN(at) || now - at > DRAFT_MAX_AGE_MS;
}

/** Loose field equality: '' / null / undefined are all "empty", strings compare trimmed. */
function sameValue(a: unknown, b: unknown): boolean {
  const na = a === null || a === undefined ? '' : a;
  const nb = b === null || b === undefined ? '' : b;
  if (typeof na === 'string' && typeof nb === 'string') return na.trim() === nb.trim();
  if (typeof na === 'number' && typeof nb === 'number') return na === nb;
  if (typeof na === 'boolean' || typeof nb === 'boolean') return na === nb;
  return JSON.stringify(na) === JSON.stringify(nb);
}

/** True when at least one field differs from what the form opened with (an untouched form stores nothing). */
export function isDraftMeaningful(snapshot: FormSnapshot | null | undefined, baseline: FormSnapshot): boolean {
  if (!snapshot) return false;
  for (const key of Object.keys(snapshot)) {
    if (!sameValue(snapshot[key], baseline[key])) return true;
  }
  return false;
}

/** Draft to resume, or null when missing, stale or identical to the opening state; stale drafts are dropped. */
export async function resumeDraft<T extends FormSnapshot>(name: string, baseline: FormSnapshot, now: number = Date.now()): Promise<T | null> {
  const row = await readDraft<T>(name);
  if (!row) return null;
  if (isDraftExpired(row.saved_at, now) || !isDraftMeaningful(row.value, baseline)) {
    clearDraft(name);
    return null;
  }
  return row.value;
}

/** Persist the open form; an untouched form (or one reverted field by field) keeps no draft. */
export function persistDraft(name: string, snapshot: FormSnapshot, baseline: FormSnapshot): void {
  if (isDraftMeaningful(snapshot, baseline)) writeDraft(name, snapshot);
  else clearDraft(name);
}
