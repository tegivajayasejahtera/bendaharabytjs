import { describe, expect, it } from 'vitest';
import {
  DISMISS_STORE, readDismissed, writeDismissed, dismissKey,
  cardDueKey, budgetOverKey, CONFLICTS_KEY, STALE_KEY, OFFLINE_BANNER_KEY, INSTALL_HINT_KEY
} from '$lib/ui/dismiss';

function fakeStore(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v)
  };
}

describe('per-day dismissals', () => {
  it('is empty when nothing was stored (and in SSR where localStorage is absent)', () => {
    expect(readDismissed('2026-12-11', fakeStore())).toEqual([]);
    expect(readDismissed('2026-12-11', null)).toEqual([]);
  });

  it('ignores a record from another day and corrupt payloads', () => {
    const day = '2026-12-11';
    expect(readDismissed(day, fakeStore({ [DISMISS_STORE]: JSON.stringify({ date: '2026-12-10', keys: ['stale'] }) }))).toEqual([]);
    expect(readDismissed(day, fakeStore({ [DISMISS_STORE]: 'not json' }))).toEqual([]);
    expect(readDismissed(day, fakeStore({ [DISMISS_STORE]: JSON.stringify({ date: day, keys: 'stale' }) }))).toEqual([]);
    expect(readDismissed(day, fakeStore({ [DISMISS_STORE]: JSON.stringify(null) }))).toEqual([]);
  });

  it('keeps only string keys of the requested day', () => {
    const s = fakeStore({ [DISMISS_STORE]: JSON.stringify({ date: '2026-12-11', keys: ['stale', 3, null, CONFLICTS_KEY] }) });
    expect(readDismissed('2026-12-11', s)).toEqual(['stale', CONFLICTS_KEY]);
  });

  it('dismisses per day: hidden today, back tomorrow', () => {
    const s = fakeStore();
    const keys = dismissKey('2026-12-11', cardDueKey('acc_1', '2026-12-15'), s);
    expect(keys).toEqual(['card:acc_1:2026-12-15']);
    expect(readDismissed('2026-12-11', s)).toEqual(['card:acc_1:2026-12-15']);
    expect(readDismissed('2026-12-12', s)).toEqual([]);
  });

  it('merges keys without duplicates and keeps the existing ones', () => {
    const s = fakeStore();
    dismissKey('2026-12-11', STALE_KEY, s);
    dismissKey('2026-12-11', STALE_KEY, s);
    const keys = dismissKey('2026-12-11', budgetOverKey('cat_food', '2026-12'), s);
    expect(keys).toEqual(['stale', 'budget:cat_food:2026-12']);
    expect(JSON.parse(s.map.get(DISMISS_STORE) ?? '{}')).toEqual({ date: '2026-12-11', keys: ['stale', 'budget:cat_food:2026-12'] });
  });

  it('writeDismissed replaces the day entry and never throws without storage', () => {
    const s = fakeStore();
    writeDismissed('2026-12-11', [CONFLICTS_KEY], s);
    expect(readDismissed('2026-12-11', s)).toEqual([CONFLICTS_KEY]);
    writeDismissed('2026-12-11', [], s);
    expect(readDismissed('2026-12-11', s)).toEqual([]);
    expect(() => writeDismissed('2026-12-11', ['x'], null)).not.toThrow();
  });

  it('builds distinct keys per alert', () => {
    expect(cardDueKey('acc_1', '2026-12-15')).toBe('card:acc_1:2026-12-15');
    expect(cardDueKey('acc_1', '2026-12-16')).not.toBe(cardDueKey('acc_1', '2026-12-15'));
    expect(budgetOverKey('cat_1', '2026-12')).toBe('budget:cat_1:2026-12');
    expect(new Set([CONFLICTS_KEY, STALE_KEY, OFFLINE_BANNER_KEY, INSTALL_HINT_KEY]).size).toBe(4);
  });
});
