// Svelte transition helpers + route direction logic (SPEC §9.2, §9.5).
import { cubicOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';
import { isReduced } from './reduced.svelte';

export const TAB_ORDER = ['/', '/riwayat', '/akun', '/lainnya'];

/** Index of the tab a path belongs to, or -1 for deeper pages. */
export function tabIndex(path: string): number {
  if (path === '/') return 0;
  const first = '/' + path.split('/')[1];
  const i = TAB_ORDER.indexOf(first);
  return i;
}

export type NavDir = 'forward' | 'back' | 'none';

export function navDirection(from: string, to: string, popstate: boolean): NavDir {
  if (from === to) return 'none';
  const a = tabIndex(from);
  const b = tabIndex(to);
  if (a >= 0 && b >= 0 && !(from.split('/').length > 2 || to.split('/').length > 2)) return b > a ? 'forward' : 'back';
  if (popstate) return 'back';
  const depthFrom = from.split('/').filter(Boolean).length;
  const depthTo = to.split('/').filter(Boolean).length;
  if (depthTo < depthFrom) return 'back';
  return 'forward';
}

export function flyIn(node: Element, { y = 8, x = 0, duration = 180, delay = 0 } = {}): TransitionConfig {
  if (isReduced()) return { duration: 0 };
  return {
    delay,
    duration,
    easing: cubicOut,
    css: (t) => 'opacity:' + t + ';transform:translate(' + (1 - t) * x + 'px,' + (1 - t) * y + 'px)'
  };
}

export function fadeIn(node: Element, { duration = 120, delay = 0 } = {}): TransitionConfig {
  return { delay, duration: isReduced() ? Math.min(duration, 120) : duration, css: (t) => 'opacity:' + t };
}

/** Stagger helper: only the first 10 items of the first render get a delay (SPEC §9.5). */
export function stagger(index: number, step = 30): number {
  return index < 10 ? index * step : 0;
}
