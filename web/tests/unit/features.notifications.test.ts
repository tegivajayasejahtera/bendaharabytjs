import { describe, it, expect } from 'vitest';
import {
  groupReminders, reminderDayState, reminderCacheKey, readCachedReminders, writeCachedReminders,
  urlBase64ToUint8Array, pushSupportStatus, REMINDER_KIND_ORDER,
  type ReminderItem
} from '../../src/lib/features/notifications/helpers';
import {
  resolveNotificationPath, buildPushNotification
} from '../../src/lib/features/notifications/push-sw';

function item(over: Partial<ReminderItem>): ReminderItem {
  return {
    id: 'x', kind: 'bill', title: 'T', detail: '', date: '2026-12-20', days_left: 1, link: '/tagihan',
    ...over
  } as ReminderItem;
}

function memStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); }
  };
}

describe('reminder grouping', () => {
  it('groups by kind in fixed section order and keeps server order inside a kind', () => {
    const items = [
      item({ id: 'a1', kind: 'approval', title: 'Approve' }),
      item({ id: 'd1', kind: 'dca', title: 'DCA' }),
      item({ id: 'b2', kind: 'bill', title: 'Bill 2', days_left: 3 }),
      item({ id: 's1', kind: 'schedule', title: 'Schedule' }),
      item({ id: 'b1', kind: 'bill', title: 'Bill 1', days_left: -1 })
    ];
    const groups = groupReminders(items);
    expect(groups.map((g) => g.kind)).toEqual(REMINDER_KIND_ORDER);
    expect(groups.find((g) => g.kind === 'bill')!.items.map((x) => x.id)).toEqual(['b2', 'b1']);
    expect(groups.map((g) => g.items.length)).toEqual([2, 1, 1, 1]);
  });

  it('drops malformed items and handles empty input', () => {
    expect(groupReminders([])).toEqual([]);
    const bad = [null, undefined, { id: 'x' }, { id: 'y', kind: 'bill', title: 'T', date: '2026-12-20' }, item({ id: 'ok' })] as unknown as ReminderItem[];
    const groups = groupReminders(bad);
    expect(groups.length).toBe(1);
    expect(groups[0].items.map((x) => x.id)).toEqual(['ok']);
  });

  it('classifies urgency buckets (approvals are pending, not overdue)', () => {
    expect(reminderDayState(item({ days_left: -2 }))).toBe('overdue');
    expect(reminderDayState(item({ days_left: 0 }))).toBe('today');
    expect(reminderDayState(item({ days_left: 5 }))).toBe('upcoming');
    expect(reminderDayState(item({ kind: 'approval', days_left: -10 }))).toBe('pending');
  });
});

describe('offline reminder cache', () => {
  it('stores last reminders per space with validation and timestamp', () => {
    const s = memStorage();
    const now = new Date('2026-12-19T12:00:00.000Z');
    const payload = { items: [item({ id: 'b1' })], generated_at: '2026-12-19T11:59:00.000Z' };
    const cached = writeCachedReminders('space-a', payload, s, now);
    expect(cached).not.toBeNull();
    expect(cached!.cached_at).toBe('2026-12-19T12:00:00.000Z');
    expect(s.map.has(reminderCacheKey('space-a'))).toBe(true);
    const read = readCachedReminders('space-a', s);
    expect(read).toEqual({ items: [item({ id: 'b1' })], generated_at: '2026-12-19T11:59:00.000Z', cached_at: '2026-12-19T12:00:00.000Z' });
    // Other spaces are isolated.
    expect(readCachedReminders('space-b', s)).toBeNull();
    // Empty list is a valid snapshot (clears stale reminders).
    writeCachedReminders('space-a', { items: [], generated_at: '2026-12-19T12:01:00.000Z' }, s, now);
    expect(readCachedReminders('space-a', s)!.items).toEqual([]);
  });

  it('returns null for missing/corrupt payloads and never throws when storage fails', () => {
    const s = memStorage();
    s.setItem(reminderCacheKey('bad'), '{not json');
    expect(readCachedReminders('bad', s)).toBeNull();
    s.setItem(reminderCacheKey('shape'), JSON.stringify({ items: 'nope' }));
    expect(readCachedReminders('shape', s)).toBeNull();
    expect(readCachedReminders('', s)).toBeNull();
    expect(readCachedReminders('x', null)).toBeNull();
    const failing = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
    expect(writeCachedReminders('x', { items: [item({ id: 'a' })], generated_at: '' }, failing)).toBeNull();
  });
});

describe('VAPID key decoding and push support', () => {
  it('decodes base64url VAPID keys to bytes', () => {
    expect(Array.from(urlBase64ToUint8Array('BAEC_w'))).toEqual([4, 1, 2, 255]);
    expect(Array.from(urlBase64ToUint8Array('BAEC_w=='))).toEqual([4, 1, 2, 255]);
    const key = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
    expect(urlBase64ToUint8Array(key).length).toBe(65);
    expect(urlBase64ToUint8Array(key)[0]).toBe(4);
  });

  it('reports why push is unavailable and whether permission can be requested', () => {
    const base = { serviceWorker: true, pushManager: true, notification: true, permission: 'default' as const, secureContext: true, standalone: false, ios: false };
    expect(pushSupportStatus(base)).toEqual({ supported: true, canRequest: true, reason: null });
    expect(pushSupportStatus({ ...base, permission: 'denied' })).toEqual({ supported: true, canRequest: false, reason: null });
    expect(pushSupportStatus({ ...base, secureContext: false })).toEqual({ supported: false, canRequest: false, reason: 'insecure' });
    expect(pushSupportStatus({ ...base, pushManager: false, ios: true, standalone: false })).toEqual({ supported: false, canRequest: false, reason: 'ios_install' });
    expect(pushSupportStatus({ ...base, pushManager: false, ios: true, standalone: true })).toEqual({ supported: false, canRequest: false, reason: 'unsupported' });
    expect(pushSupportStatus({ ...base, notification: false })).toEqual({ supported: false, canRequest: false, reason: 'unsupported' });
  });
});

describe('service worker push helpers', () => {
  it('resolves reminder links under the base path and rejects unsafe targets', () => {
    expect(resolveNotificationPath('/bendahara-v3', '/tagihan')).toBe('/bendahara-v3/tagihan');
    expect(resolveNotificationPath('/bendahara-v3', 'jadwal')).toBe('/bendahara-v3/jadwal');
    expect(resolveNotificationPath('/bendahara-v3', '/bendahara-v3/aset')).toBe('/bendahara-v3/aset');
    expect(resolveNotificationPath('/bendahara-v3', '')).toBe('/bendahara-v3/pengingat');
    expect(resolveNotificationPath('/bendahara-v3', null)).toBe('/bendahara-v3/pengingat');
    expect(resolveNotificationPath('/bendahara-v3/', '/persetujuan')).toBe('/bendahara-v3/persetujuan');
    expect(resolveNotificationPath('', '/tagihan')).toBe('/tagihan');
    expect(resolveNotificationPath('', '')).toBe('/pengingat');
    expect(resolveNotificationPath('/bendahara-v3', 'https://app.example/bendahara-v3/aset', 'https://app.example')).toBe('/bendahara-v3/aset');
    expect(resolveNotificationPath('/bendahara-v3', 'https://app.example/aset', 'https://app.example')).toBe('/bendahara-v3/aset');
    expect(resolveNotificationPath('/bendahara-v3', '/tagihan', 'https://app.example')).toBe('/bendahara-v3/tagihan');
    // Off-origin, protocol-relative and script URLs fall back to the reminder center.
    expect(resolveNotificationPath('/bendahara-v3', 'https://evil.example/x', 'https://app.example')).toBe('/bendahara-v3/pengingat');
    expect(resolveNotificationPath('/bendahara-v3', '//evil.example/x', 'https://app.example')).toBe('/bendahara-v3/pengingat');
    expect(resolveNotificationPath('/bendahara-v3', 'javascript:alert(1)', 'https://app.example')).toBe('/bendahara-v3/pengingat');
    expect(resolveNotificationPath('/bendahara-v3', 'https://evil.example/x')).toBe('/bendahara-v3/pengingat');
  });

  it('builds notification options with base-prefixed icon/badge and safe data.url', () => {
    const n = buildPushNotification('/bendahara-v3', {
      title: 'Pengingat tagihan: Internet', body: 'Rp 300.000 · jatuh tempo dalam 1 hari', url: '/tagihan', tag: 'bd-bill:1'
    }, 'https://app.example');
    expect(n.title).toBe('Pengingat tagihan: Internet');
    expect(n.options).toEqual({
      body: 'Rp 300.000 · jatuh tempo dalam 1 hari',
      tag: 'bd-bill:1',
      icon: '/bendahara-v3/icons/icon-192.png',
      badge: '/bendahara-v3/icons/icon-192.png',
      data: { url: '/bendahara-v3/tagihan' }
    });
    const fallback = buildPushNotification('/bendahara-v3', {});
    expect(fallback.title).toBe('Bendahara');
    expect(fallback.options.body).toBe('');
    expect(fallback.options.tag).toBe('bd-reminder');
    expect(fallback.options.data.url).toBe('/bendahara-v3/pengingat');
    const longTag = buildPushNotification('', { title: 'X', tag: 't'.repeat(300) });
    expect(longTag.options.tag.length).toBeLessThanOrEqual(128);
    expect(longTag.options.icon).toBe('/icons/icon-192.png');
  });
});
