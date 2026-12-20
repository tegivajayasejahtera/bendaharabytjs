// Best-effort removal of this account's local browser data after server-side deletion.
// Only Bendahara account/space keys and databases are touched; device preferences and the app
// shell cache stay intact.
import { closeBd } from '$lib/db/idb';
import { accountDbNamesToRemove, accountLocalKeysToRemove } from './model';

export async function clearLocalAccountData(username: string, spaceIds: string[]): Promise<void> {
  try {
    for (const key of accountLocalKeysToRemove(spaceIds)) localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
  try {
    await closeBd();
  } catch {
    /* no open database */
  }
  // Receipt images live in their own Cache Storage bucket and may belong to the deleted account.
  try {
    if (typeof caches !== 'undefined') await caches.delete('bd-receipts');
  } catch {
    /* Cache Storage unavailable */
  }
  if (typeof indexedDB === 'undefined') return;
  let existing: string[] = [];
  try {
    const listDatabases = (indexedDB as unknown as { databases?: () => Promise<{ name?: string }[]> }).databases;
    if (typeof listDatabases === 'function') {
      const list = await listDatabases.call(indexedDB);
      existing = list.map((d) => d.name).filter((n): n is string => typeof n === 'string' && n.length > 0);
    }
  } catch {
    /* indexedDB.databases() is optional */
  }
  const names = accountDbNamesToRemove(username, spaceIds, existing);
  await Promise.all(
    names.map(
      (name) =>
        new Promise<void>((resolve) => {
          try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
          } catch {
            resolve();
          }
        })
    )
  );
}
