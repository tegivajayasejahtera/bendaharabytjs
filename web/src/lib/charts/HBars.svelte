<script lang="ts">
  import { Draw, inview } from './draw.svelte';
  import { staggerP } from './scale';
  import { t } from '$lib/i18n/lang.svelte';

  export interface HRow { label: string; value: number; colour?: string; hint?: string }
  let { rows, format, ariaLabel }: { rows: HRow[]; format: (n: number) => string; ariaLabel?: string } = $props();
  const draw = new Draw(600);
  const max = $derived(Math.max(1, ...rows.map((r) => r.value)));
</script>

<ul class="hb" use:inview={draw} aria-label={ariaLabel || t('Diagram batang mendatar', 'Horizontal bar chart')}>
  {#each rows as r, i (r.label)}
    <li>
      <div class="hb__top"><span class="hb__name">{r.label}</span><span class="bd-num">{format(r.value)}</span></div>
      <div class="hb__track"><div class="hb__bar" style="width:{(r.value / max) * 100}%;transform:scaleX({staggerP(draw.p, i, rows.length, 0.6)});background:{r.colour ?? 'var(--color-accent)'}"></div></div>
      {#if r.hint}<span class="bd-caption">{r.hint}</span>{/if}
    </li>
  {/each}
</ul>

<style>
  .hb {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .hb__top {
    display: flex;
    justify-content: space-between;
    gap: var(--space-3);
    font-size: var(--text-sm-size);
    margin-bottom: 4px;
  }
  .hb__name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .hb__track {
    height: 10px;
    background: var(--color-surface-sunken);
    border-radius: var(--radius-xs);
    overflow: hidden;
  }
  .hb__bar {
    height: 100%;
    border-radius: var(--radius-xs);
    transform-origin: left center;
  }
</style>
