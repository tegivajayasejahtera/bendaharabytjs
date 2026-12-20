// Public entry point for the v3 offline cache + outbox layer.
export * from './types';
export * from './context';
export * from './queue';
export * from './optimistic';
export { cacheKeyFor, getOfflineStore, OFFLINE_DB_NAME } from './store';
export {
  offlineGet, offlineMutate, onlineOnly, flushOutbox, manualRetry, retryOp, retryFailedOps, discardOp,
  purgeAllOfflineData, startOfflineSync, resumeOfflineSync, isOnline,
  getOfflineSnapshot, subscribeOfflineStatus, refreshOfflineStatus,
  resetOfflineForTests, simulateReloadForTests,
} from './engine';
export type { OfflineMutationOptions } from './engine';
