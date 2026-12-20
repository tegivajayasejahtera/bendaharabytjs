// Pure helpers for the reminder center and Web Push UI. No Svelte/DOM imports so unit tests can
// exercise grouping, caching, VAPID key decoding and support detection directly.

export type ReminderKind = 'bill' | 'schedule' | 'dca' | 'approval';

export interface ReminderItem {
  id: string;
  kind: ReminderKind;
  subtype?: string;
  title: string;
  detail: string;
  date: string;
  days_left: number;
  link: string;
  priority?: number;
  amount?: number;
  currency?: string;
  status?: string;
  [key: string]: unknown;
}

export interface RemindersPayload {
  items: ReminderItem[];
  generated_at: string;
}

export interface CachedReminders extends RemindersPayload {
  cached_at: string;
}

/** Display order of reminder sections. */
export const REMINDER_KIND_ORDER: ReminderKind[] = ['bill', 'schedule', 'dca', 'approval'];

function isReminderItem(x: unknown): x is ReminderItem {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.kind === 'string' && typeof o.title === 'string'
    && typeof o.date === 'string' && typeof o.days_left === 'number';
}

/** Keep only well-formed items and group them by kind in fixed order (items keep server order). */
export function groupReminders(items: ReminderItem[]): { kind: ReminderKind; items: ReminderItem[] }[] {
  const safe = Array.isArray(items) ? items.filter(isReminderItem) : [];
  const out: { kind: ReminderKind; items: ReminderItem[] }[] = [];
  for (const kind of REMINDER_KIND_ORDER) {
    const list = safe.filter((it) => it.kind === kind);
    if (list.length) out.push({ kind, items: list });
  }
  return out;
}

export type ReminderDayState = 'overdue' | 'today' | 'upcoming' | 'pending';

/** Urgency bucket for the annotation chip. Approvals are pending rather than overdue. */
export function reminderDayState(item: Pick<ReminderItem, 'kind' | 'days_left'>): ReminderDayState {
  if (item.kind === 'approval') return 'pending';
  if (item.days_left < 0) return 'overdue';
  if (item.days_left === 0) return 'today';
  return 'upcoming';
}

const CACHE_PREFIX = 'bd.reminders.v1.';

export function reminderCacheKey(spaceId: string): string {
  return CACHE_PREFIX + spaceId;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Last reminder snapshot stored per space for offline display; null when missing/corrupt. */
export function readCachedReminders(spaceId: string, storage: StorageLike | null = defaultStorage()): CachedReminders | null {
  if (!spaceId || !storage) return null;
  try {
    const raw = storage.getItem(reminderCacheKey(spaceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedReminders>;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return {
      items: parsed.items.filter(isReminderItem),
      generated_at: typeof parsed.generated_at === 'string' ? parsed.generated_at : '',
      cached_at: typeof parsed.cached_at === 'string' ? parsed.cached_at : ''
    };
  } catch {
    return null;
  }
}

export function writeCachedReminders(
  spaceId: string,
  payload: RemindersPayload,
  storage: StorageLike | null = defaultStorage(),
  now: Date = new Date()
): CachedReminders | null {
  if (!spaceId || !storage) return null;
  const cached: CachedReminders = {
    items: Array.isArray(payload.items) ? payload.items.filter(isReminderItem) : [],
    generated_at: payload.generated_at || '',
    cached_at: now.toISOString()
  };
  try {
    storage.setItem(reminderCacheKey(spaceId), JSON.stringify(cached));
    return cached;
  } catch {
    return null;
  }
}

/** Decode a base64url VAPID public key into the bytes PushManager.subscribe expects. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const normalized = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export interface PushEnv {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  permission: 'default' | 'granted' | 'denied' | 'unsupported';
  secureContext: boolean;
  standalone: boolean;
  ios: boolean;
}

export type PushUnsupportedReason = 'insecure' | 'ios_install' | 'unsupported';

export interface PushSupport {
  supported: boolean;
  canRequest: boolean;
  reason: PushUnsupportedReason | null;
}

/** Pure capability check so the page can explain why push is unavailable (HTTPS, iOS PWA, browser). */
export function pushSupportStatus(env: PushEnv): PushSupport {
  if (!env.secureContext) return { supported: false, canRequest: false, reason: 'insecure' };
  if (!env.serviceWorker || !env.pushManager || !env.notification) {
    return {
      supported: false,
      canRequest: false,
      reason: env.ios && !env.standalone ? 'ios_install' : 'unsupported'
    };
  }
  return { supported: true, canRequest: env.permission !== 'denied', reason: null };
}
