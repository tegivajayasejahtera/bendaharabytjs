<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Draw, inview } from './draw.svelte';
  import { donutSlices, sliceDraw } from './scale';
  import { t } from '$lib/i18n/lang.svelte';

  export interface DonutSlice { label: string; value: number; colour: string }
  let {
    slices, size = 188, stroke = 28, selected = null, onselect, centre, ariaLabel
  }: {
    slices: DonutSlice[]; size?: number; stroke?: number; selected?: number | null; onselect?: (i: number) => void; centre?: Snippet; ariaLabel?: string;
  } = $props();

  const draw = new Draw(600);
  const r = $derived((size - stroke) / 2);
  const c = $derived(2 * Math.PI * r);
  const geo = $derived(donutSlices(slices.map((s) => s.value)));
  const gap = $derived(slices.filter((s) => s.value > 0).length > 1 ? 2 : 0);
</script>

<div class="donut" style="width:{size}px;height:{size}px" use:inview={draw}>
  <svg class="bd-chart" viewBox="0 0 {size} {size}" role="img" aria-label={ariaLabel || t('Diagram donat', 'Donut chart')} width={size} height={size}>
    <circle cx={size / 2} cy={size / 2} {r} fill="none" style="stroke:var(--color-surface-sunken)" stroke-width={stroke} />
    <g transform="rotate(-90 {size / 2} {size / 2})">
      {#each geo as g (g.index)}
        {#if g.value > 0}
          {@const vis = sliceDraw(g, draw.p) * c}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <circle
            cx={size / 2} cy={size / 2} {r} fill="none"
            style="stroke:{slices[g.index].colour};opacity:{selected == null || selected === g.index ? 1 : 0.3};transition:opacity 160ms;cursor:{onselect ? 'pointer' : 'default'};pointer-events:stroke"
            stroke-width={selected === g.index ? stroke + 4 : stroke}
            stroke-dasharray="{Math.max(0, vis - gap)} {c}"
            stroke-dashoffset={-(g.start * c + gap / 2)}
            role={onselect ? 'button' : undefined}
            tabindex={onselect ? 0 : undefined}
            aria-label={slices[g.index].label}
            onclick={() => onselect?.(g.index)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && onselect?.(g.index)}
          />
        {/if}
      {/each}
    </g>
  </svg>
  {#if centre}<div class="donut__centre">{@render centre()}</div>{/if}
</div>

<style>
  .donut {
    position: relative;
    margin: 0 auto;
  }
  .donut__centre {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    pointer-events: none;
    padding: 0 28px;
  }
</style>