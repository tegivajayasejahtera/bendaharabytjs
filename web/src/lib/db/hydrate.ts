// IndexedDB -> in-memory ledger store (SPEC §6.1, §8.2).
import { getDb, loadAll } from './idb';
import { ledger } from '$lib/stores/ledger.svelte';
import { onBroadcast } from './repo';
import { syncStatus } from '$lib/sync/status.svelte';
import { refreshQueued } from './repo';
import { conflictCount } from './idb';
import type { EntityName, Row } from '$lib/api/types';

export async function hydrate(): Promise<void> {
  const { data, rates } = await loadAll();
  ledger.load(data, rates);
  ledger.ready = true;
  await refreshQueued();
  syncStatus.conflicts = await conflictCount();
}

/** Reload specific rows from IndexedDB (used for multi-tab broadcasts). */
export async function reloadRows(changed: { entity: EntityName; ids: string[] }[]): Promise<void> {
  const db = await getDb();
  for (const c of changed) {
    const ups: Row[] = [];
    const rem: string[] = [];
    for (const id of c.ids) {
      const r = (await db.get(c.entity, id)) as Row | undefined;
      if (r) ups.push(r);
      else rem.push(id);
    }
    ledger.apply(c.entity, ups, rem);
  }
  await refreshQueued();
  syncStatus.conflicts = await conflictCount();
}

let listening = false;
export function listenBroadcast() {
  if (listening) return;
  listening = true;
  onBroadcast((msg) => {
    if (msg?.type === 'rows') void reloadRows(msg.changed ?? []);
    else if (msg?.type === 'status') void hydrate();
  });
}
