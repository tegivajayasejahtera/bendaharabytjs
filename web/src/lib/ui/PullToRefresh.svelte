<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { ui } from '$lib/stores/ui.svelte';
  import { isReduced } from '$lib/motion/reduced.svelte';

  let { onrefresh, children }: { onrefresh: () => Promise<unknown> | unknown; children: Snippet } = $props();
  let pull = $state(0);
  let busy = $state(false);
  let crossed = false;
  let startY = 0;
  let active = $state(false);
  let wrap: HTMLElement | undefined = $state();

  $effect(() => {
    const el = wrap;
    if (!el) return;
    const ts = (e: TouchEvent) => {
      if (busy || ui.dialogsOpen > 0 || window.scrollY > 0) return;
      startY = e.touches[0].clientY;
      active = true;
      crossed = false;
    };
    const tm = (e: TouchEvent) => {
      if (!active) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || window.scrollY > 0) {
        pull = 0;
        return;
      }
      if (e.cancelable) e.preventDefault();
      pull = Math.min(110, dy * 0.5);
      if (pull >= 64 && !crossed) {
        crossed = true;
        haptic('tick');
      }
    };
    const te = async () => {
      if (!active) return;
      active = false;
      if (pull >= 64) {
        busy = true;
        pull = 48;
        const t0 = performance.now();
        try {
          await onrefresh();
        } finally {
          const rest = Math.max(0, 400 - (performance.now() - t0));
          setTimeout(() => {
            busy = false;
            pull = 0;
          }, rest);
        }
      } else pull = 0;
    };
    el.addEventListener('touchstart', ts, { passive: true });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
    };
  });
</script>

<div bind:this={wrap}>
  <div class="bd-ptr" style="height:{pull}px;transition:{active ? 'none' : isReduced() ? 'none' : 'height 180ms var(--bd-ease-out)'}" aria-hidden="true">
    {#if pull > 8}
      <span style="transform:rotate({busy ? 0 : pull * 4}deg);display:inline-flex" class={busy ? 'bd-pulse' : ''}><Icon name="refresh" /></span>
    {/if}
  </div>
  {@render children()}
</div>