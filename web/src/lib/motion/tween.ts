import { cubicOut } from 'svelte/easing';
import { Tween } from 'svelte/motion';
import { isReduced } from './reduced.svelte';

/** Tween configured per SPEC §9.3; with reduced motion the value jumps. */
export function makeTween(initial: number, duration = 600): Tween<number> {
  return new Tween(initial, { duration: isReduced() ? 0 : duration, easing: cubicOut });
}
