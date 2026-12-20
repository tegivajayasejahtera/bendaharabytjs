// Per-day dismissal of alerts and info banners (feedback round 2026-12-11, SPEC §8.5).
//
// One localStorage entry holds the keys dismissed *today*:
//   { date: "YYYY-MM-DD", keys: ["card:<ref_id>:<due>", "conflicts", ...] }
// When the household day rolls over the entry no longer matches, so a bill alert for a card that
// is still unpaid comes back tomorrow, while a paid bill disappears because dueList stops listing
// it. Same contract for the shell banners (offline) and the install hint.
//
// This lives in lib/ui because both lib/ui/ShellBanners.svelte and the dashboard feature folder
// consume it (a feature module must not be a dependency of the shell).
export const DISMISS_STORE = 'bd.dismissed';

export interface DismissStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage when the browser exposes it (null during SSR and in locked-down private modes). */
function store(): DismissStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Keys dismissed for `day` (YYYY-MM-DD). Empty when nothing was dismissed today. */
export function readDismissed(day: string, s: DismissStorage | null = store()): string[] {
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(DISMISS_STORE) ?? 'null') as { date?: unknown; keys?: unknown } | null;
    if (!raw || raw.date !== day || !Array.isArray(raw.keys)) return [];
    return raw.keys.filter((k): k is string => typeof k === 'string');
  } catch {
    return [];
  }
}

/** Persist today's dismissed keys; a different day simply overwrites yesterday's entry. */
export function writeDismissed(day: string, keys: string[], s: DismissStorage | null = store()): void {
  if (!s) return;
  try {
    s.setItem(DISMISS_STORE, JSON.stringify({ date: day, keys }));
  } catch {
    /* storage full or unavailable: the dismissal still applies for this view */
  }
}

/** Add one key to today's set and persist it. Returns the new set. */
export function dismissKey(day: string, key: string, s: DismissStorage | null = store()): string[] {
  const keys = readDismissed(day, s);
  if (!keys.includes(key)) keys.push(key);
  writeDismissed(day, keys, s);
  return keys;
}

// Alert / banner keys. One key per distinct alert so an X only hides its own row.
export function cardDueKey(refId: string, due: string): string {
  return 'card:' + refId + ':' + due;
}
export const CONFLICTS_KEY = 'conflicts';
export const STALE_KEY = 'stale';
export function budgetOverKey(categoryId: string, month: string): string {
  return 'budget:' + categoryId + ':' + month;
}
export const OFFLINE_BANNER_KEY = 'offline';
export const INSTALL_HINT_KEY = 'install';
