// Konflik resolution (SPEC §6.5).
import { conflictDelete, conflictsAll, conflictCount } from '$lib/db/idb';
import { batch } from '$lib/db/repo';
import { syncStatus } from './status.svelte';
import type { ConflictEntry } from '$lib/api/types';

export async function listConflicts(): Promise<ConflictEntry[]> {
  return conflictsAll();
}

async function refreshCount() {
  syncStatus.conflicts = await conflictCount();
}

/** "Pakai milik saya": re-send my data (or delete) on top of the server version. */
export async function useMine(c: ConflictEntry): Promise<void> {
  if (c.kind === 'conflict') {
    const base = c.server?.version ?? 0;
    if (c.op === 'delete' || !c.mine) await batch([{ entity: c.entity, id: c.id, delete: true }]);
    else await batch([{ entity: c.entity, id: c.id, data: c.mine, baseVersion: base || 1 }]);
  }
  await conflictDelete(c.op_id);
  await refreshCount();
}

/** "Pakai server": the server copy is already applied locally; just forget my version. */
export async function useServer(c: ConflictEntry): Promise<void> {
  await conflictDelete(c.op_id);
  await refreshCount();
}

export async function discardConflict(c: ConflictEntry): Promise<void> {
  await conflictDelete(c.op_id);
  await refreshCount();
}

/**
 * Log a synced activity when a push surfaced new conflicts, so both members can see that a device
 * hit one (the Konflik list itself stays per device). The row is written with audit disabled, so
 * this never recurses, and it is queued for the next sync cycle.
 */
export async function logSyncConflicts(count: number): Promise<void> {
  if (count <= 0) return;
  await batch([{
    entity: 'activities',
    data: {
      kind: 'conflict', action: 'mixed',
      summary: count > 1 ? `Konflik sinkron: ${count} perubahan perlu dicek` : 'Konflik sinkron: 1 perubahan perlu dicek',
      detail: { conflict: { count } },
      count
    }
  }], { audit: false });
}
