<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { Draw, inview } from './draw.svelte';
  import { ringGeometry } from './scale';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    value, size = 96, stroke = 10, status = 'accent', children, ariaLabel
  }: { value: number; size?: number; stroke?: number; status?: 'accent' | 'ok' | 'warn' | 'over'; children?: Snippet; ariaLabel?: string } = $props();

  const draw = new Draw(700);
  const g = $derived(ringGeometry(size, stroke));
  const ratio = $derived(Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1)));
  // Data updates tween the geometry (300 ms) instead of redrawing.
  const rt = new Tween(0, { easing: cubicOut });
  let seeded = false;
  $effect(() => {
    const v = ratio;
    if (!seeded) {
      seeded = true;
      void rt.set(v, { duration: 0 });
    } else void rt.set(v, { duration: isReduced() ? 0 : 300 });
  });
  const shown = $derived(rt.current * draw.p);
  const colour = $derived(
    draw.p < 0.999 || status === 'accent' ? 'var(--color-accent)' : status === 'ok' ? 'var(--color-success)' : status === 'warn' ? 'var(--color-warning)' : 'var(--color-error)'
  );
</script>

<div class="ring" style="width:{size}px;height:{size}px" use:inview={draw}>
  <svg class="bd-chart" viewBox="0 0 {size} {size}" width={size} height={size} role="img" aria-label={ariaLabel || t('Diagram kemajuan', 'Progress ring')}>
    <circle cx={g.cx} cy={g.cy} r={g.r} fill="none" style="stroke:var(--color-surface-sunken)" stroke-width={stroke} />
    <circle
      cx={g.cx} cy={g.cy} r={g.r} fill="none" style="stroke:{colour}" stroke-width={stroke} stroke-linecap="round"
      stroke-dasharray={g.c} stroke-dashoffset={g.c * (1 - shown)} transform="rotate(-90 {g.cx} {g.cy})"
    />
  </svg>
  {#if children}<div class="ring__c">{@render children()}</div>{/if}
</div>

<style>
  .ring {
    position: relative;
    flex: none;
  }
  .ring__c {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    pointer-events: none;
  }
</style>
