// Draw-in driver shared by all charts (SPEC §9.4): one Tween 0..1, started once when >= 30% visible.
import { cubicOut } from 'svelte/easing';
import { Tween } from 'svelte/motion';
import { isReduced } from '$lib/motion/reduced.svelte';

export class Draw {
  #tw: Tween<number>;
  #started = false;
  duration: number;

  constructor(duration = 700) {
    this.duration = duration;
    this.#tw = new Tween(isReduced() ? 1 : 0, { easing: cubicOut });
    this.#started = isReduced();
  }

  /** Progress 0..1 (always 1 with reduced motion). */
  get p(): number {
    return this.#tw.current;
  }
  get started(): boolean {
    return this.#started;
  }

  start(delay = 0) {
    if (this.#started) return;
    this.#started = true;
    void this.#tw.set(1, { duration: isReduced() ? 0 : this.duration, delay: isReduced() ? 0 : delay });
  }

  /** Re-run from zero (e.g. when the chart's identity changes, such as another category). */
  restart() {
    if (isReduced()) return;
    void this.#tw.set(0, { duration: 0 }).then(() => {
      void this.#tw.set(1, { duration: this.duration });
    });
    this.#started = true;
  }
}

/** Svelte action: start the draw the first time the node is at least 30% visible. */
export function inview(node: Element, draw: Draw) {
  if (draw.started) return {};
  if (typeof IntersectionObserver === 'undefined') {
    draw.start();
    return {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        draw.start();
        io.disconnect();
      }
    },
    { threshold: 0.3 }
  );
  io.observe(node);
  return { destroy: () => io.disconnect() };
}
