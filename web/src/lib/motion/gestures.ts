// Pointer gesture helpers (SPEC §9.5). Horizontal intent is detected after 10 px; vertical scroll is never blocked.
import { haptic } from './haptics';

export interface HSwipeOptions {
  onSwipe: (dir: 'left' | 'right') => void;
  /** px the content follows the finger (0.5 factor applied). */
  onDrag?: (dx: number) => void;
  onEnd?: () => void;
  threshold?: number;
  disabled?: boolean;
}

/** Svelte action: horizontal month swipe for headers / hero / calendar. */
export function hswipe(node: HTMLElement, opts: HSwipeOptions) {
  let o = opts;
  let sx = 0;
  let sy = 0;
  let t0 = 0;
  let active = false;
  let locked = false;
  let id = -1;

  const down = (e: PointerEvent) => {
    if (o.disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-hswipe], input, textarea, select')) return;
    sx = e.clientX;
    sy = e.clientY;
    t0 = performance.now();
    active = true;
    locked = false;
    id = e.pointerId;
  };
  const move = (e: PointerEvent) => {
    if (!active || e.pointerId !== id) return;
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    if (!locked) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) locked = true;
      else if (Math.abs(dy) > 10) active = false;
    }
    if (locked) o.onDrag?.(dx * 0.5);
  };
  const up = (e: PointerEvent) => {
    if (!active || e.pointerId !== id) return;
    active = false;
    const dx = e.clientX - sx;
    const dt = Math.max(1, performance.now() - t0);
    o.onEnd?.();
    if (locked && (Math.abs(dx) > (o.threshold ?? 60) || Math.abs(dx) / dt > 0.4)) {
      haptic('tick');
      o.onSwipe(dx < 0 ? 'left' : 'right');
    }
  };
  const cancel = () => {
    if (active && locked) o.onEnd?.();
    active = false;
  };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', cancel);
  return {
    update(n: HSwipeOptions) {
      o = n;
    },
    destroy() {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', cancel);
    }
  };
}
