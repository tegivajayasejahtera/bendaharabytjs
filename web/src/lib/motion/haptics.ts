// Haptics (SPEC §9.7). navigator.vibrate exists on Android only; everything else is a silent no-op.
import { prefs } from '$lib/stores/prefs.svelte';

export type HapticKind = 'key' | 'tick' | 'success' | 'warning' | 'error' | 'delete' | 'celebrate';

const PATTERNS: Record<HapticKind, number | number[]> = {
  key: 5,
  tick: 8,
  success: [12, 40, 18],
  warning: [20, 60, 20],
  error: [40, 40, 40],
  delete: 20,
  celebrate: [15, 30, 15, 30, 40]
};

export function haptic(kind: HapticKind): void {
  if (prefs.haptics !== 'on') return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  // Chrome logs a console error for vibrate() before the first user gesture
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return;
  try {
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    /* ignore */
  }
}

export const hapticsSupported = () => typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';