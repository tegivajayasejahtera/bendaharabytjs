<script lang="ts">
  import { Draw, inview } from './draw.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  export interface Segment { label: string; value: number; colour: string }
  let { segments, format, height = 14, ariaLabel }: { segments: Segment[]; format: (n: number) => string; height?: number; ariaLabel?: string } = $props();
  const draw = new Draw(500);
  const total = $derived(segments.reduce((s, x) => s + Math.max(0, x.value), 0));
</script>

<div use:inview={draw} role="img" aria-label={ariaLabel || t('Pembagian', 'Breakdown')}>
  <div class="sb" style="height:{height}px">
    <div class="sb__in" style="transform:scaleX({draw.p})">
      {#each segments as s (s.label)}
        {#if s.value > 0}<span style="flex:{s.value};background:{s.colour}" title="{s.label} {format(s.value)}"></span>{/if}
      {/each}
    </div>
  </div>
  <ul class="sb__legend">
    {#each segments as s (s.label)}
      <li>
        <i style="background:{s.colour}"></i>
        <span class="sb__name">{s.label}</span>
        <span class="bd-num">{format(s.value)}</span>
        <span class="bd-caption bd-num">{total > 0 ? Math.round((s.value / total) * 100) : 0}%</span>
      </li>
    {/each}
  </ul>
</div>

<style>
  .sb {
    background: var(--color-surface-sunken);
    border-radius: var(--radius-xs);
    overflow: hidden;
  }
  .sb__in {
    display: flex;
    height: 100%;
    gap: 2px;
    transform-origin: left center;
  }
  .sb__in span:first-child {
    border-radius: var(--radius-xs) 0 0 var(--radius-xs);
  }
  .sb__legend {
    list-style: none;
    margin: var(--space-3) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .sb__legend li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm-size);
  }
  .sb__legend i {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    flex: none;
  }
  .sb__name {
    flex: 1;
  }
</style>
