<script lang="ts" module>
  // Only one row open at a time (SPEC §9.5).
  let openRow: { close: () => void } | null = null;
  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', (e) => {
      if (openRow && !(e.target as HTMLElement | null)?.closest('.bd-swipe--open')) {
        openRow.close();
        openRow = null;
      }
    }, true);
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { isReduced } from '$lib/motion/reduced.svelte';

  export interface SwipeAction { label: string; icon?: string; tone?: 'accent' | 'danger'; onaction: () => void }
  let { actions, children, flash = false }: { actions: SwipeAction[]; children: Snippet; flash?: boolean } = $props();
  // actions[0]: revealed by swiping right (left edge, "Ubah"); actions[1]: revealed by swiping left (right edge, "Hapus")
  const startAction = $derived(actions[0]);
  const endAction = $derived(actions[1]);
  const W = 88;

  let x = $state(0);
  let animate = $state(false);
  let el: HTMLElement | undefined = $state();
  let sx = 0, sy = 0, sx0 = 0, t0 = 0;
  let tracking = false, locked = false, moved = false;
  const self = { close: () => snap(0) };

  function snap(to: number) {
    animate = !isReduced();
    x = to;
    if (to === 0 && openRow === self) openRow = null;
  }
  function down(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (openRow && openRow !== self) openRow.close();
    sx = e.clientX;
    sy = e.clientY;
    sx0 = x;
    t0 = performance.now();
    tracking = true;
    locked = false;
    moved = false;
    animate = false;
  }
  function move(e: PointerEvent) {
    if (!tracking) return;
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    if (!locked) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        locked = true;
        moved = true;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } else if (Math.abs(dy) > 10) {
        tracking = false;
        return;
      }
    }
    if (locked) {
      const width = el?.offsetWidth ?? 360;
      let nx = sx0 + dx;
      if (!startAction) nx = Math.min(0, nx);
      if (!endAction) nx = Math.max(0, nx);
      x = Math.max(-width, Math.min(width, nx));
    }
  }
  function up(e: PointerEvent) {
    if (!tracking) return;
    tracking = false;
    if (!locked) return;
    const width = el?.offsetWidth ?? 360;
    const dt = Math.max(1, performance.now() - t0);
    const v = (e.clientX - sx) / dt;
    if (x > width * 0.6 && startAction) return fire(startAction);
    if (x < -width * 0.6 && endAction) return fire(endAction);
    if ((x > W * 0.4 || v > 0.5) && startAction && x > 0) {
      snap(W);
      openRow = self;
    } else if ((x < -W * 0.4 || v < -0.5) && endAction && x < 0) {
      snap(-W);
      openRow = self;
    } else snap(0);
  }
  function fire(a: SwipeAction) {
    haptic(a.tone === 'danger' ? 'delete' : 'tick');
    snap(0);
    a.onaction();
  }
  function clickCapture(e: MouseEvent) {
    if (moved) {
      e.preventDefault();
      e.stopPropagation();
      moved = false;
    } else if (x !== 0) {
      e.preventDefault();
      e.stopPropagation();
      snap(0);
    }
  }
</script>

<div data-no-hswipe class="bd-swipe {x !== 0 ? 'bd-swipe--open' : ''} {flash ? 'bd-flash' : ''}" bind:this={el}>
  {#if startAction}
    <div class="bd-swipe__actions bd-swipe__actions--left" style="width:{Math.max(W, x)}px" aria-hidden={x <= 0}>
      <button type="button" class="bd-swipe__action {startAction.tone === 'danger' ? 'bd-swipe__action--danger' : ''}" style="width:{Math.max(W, x)}px" tabindex={x > 0 ? 0 : -1} onclick={() => fire(startAction)}>
        {#if startAction.icon}<Icon name={startAction.icon} />{/if}{startAction.label}
      </button>
    </div>
  {/if}
  {#if endAction}
    <div class="bd-swipe__actions bd-swipe__actions--right" style="width:{Math.max(W, -x)}px" aria-hidden={x >= 0}>
      <button type="button" class="bd-swipe__action {endAction.tone === 'danger' ? 'bd-swipe__action--danger' : ''}" style="width:{Math.max(W, -x)}px" tabindex={x < 0 ? 0 : -1} onclick={() => fire(endAction)}>
        {#if endAction.icon}<Icon name={endAction.icon} />{/if}{endAction.label}
      </button>
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="bd-swipe__content"
    style="transform:translateX({x}px);{animate ? 'transition:transform 220ms var(--bd-ease-emph)' : ''}"
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}
    onclickcapture={clickCapture}
    ontransitionend={() => (animate = false)}
  >
    {@render children()}
  </div>
</div>