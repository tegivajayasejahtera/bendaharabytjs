// Sync status (SPEC §6.4): drives the header dot, banners and the Lainnya footer.
export type SyncState = 'idle' | 'syncing' | 'offline' | 'error' | 'auth';

class SyncStatus {
  state = $state<SyncState>('idle');
  queued = $state(0);
  conflicts = $state(0);
  lastOkAt = $state<string | null>(null);
  lastError = $state<string | null>(null);
  /** Set when a new service worker is waiting. */
  updateReady = $state(false);
}

export const syncStatus = new SyncStatus();
