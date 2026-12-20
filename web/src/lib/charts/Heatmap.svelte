<script lang="ts">
  import { Draw, inview } from './draw.svelte';
  import { quantileSteps, staggerP } from './scale';
  import { isoWeekday, lastDayOfMonth } from '$domain/date.js';
  import { weekdayNames } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    month, values, today = '', ontap, format, ariaLabel
  }: { month: string; values: Record<string, number>; today?: string; ontap?: (date: string) => void; format: (n: number) => string; ariaLabel?: string } = $props();

  const draw = new Draw(400);
  const y = $derived(Number(month.slice(0, 4)));
  const m = $derived(Number(month.slice(5, 7)));
  const days = $derived(lastDayOfMonth(y, m));
  const offset = $derived(isoWeekday(month + '-01') - 1);
  const step = $derived(quantileSteps(Object.values(values), 5));
  const cells = $derived(
    Array.from({ length: days }, (_, i) => {
      const d = month + '-' + String(i + 1).padStart(2, '0');
      const v = values[d] ?? 0;
      return { d, day: i + 1, v, s: step(v) };
    })
  );
  const ALPHA = [0, 14, 30, 48, 68, 88];
  const weekdays = $derived(weekdayNames(true));
</script>

<div use:inview={draw} role="group" aria-label={ariaLabel || t('Kalender panas pengeluaran', 'Spending heatmap')}>
  <div class="hm__head">
    {#each weekdays as w (w)}<span>{w}</span>{/each}
  </div>
  <div class="hm__grid">
    {#each Array(offset) as _, i (i)}<span></span>{/each}
    {#each cells as c, i (c.d)}
      <button
        type="button" class="hm__cell" class:hm__cell--today={c.d === today} data-step={c.s}
        style="opacity:{staggerP(draw.p, i, cells.length, 0.4)};background:{c.s ? 'color-mix(in srgb, var(--color-accent) ' + ALPHA[c.s] + '%, var(--color-surface))' : 'var(--color-surface-sunken)'};color:{c.s >= 4 ? 'var(--color-text-inverse)' : 'var(--color-text)'}"
        aria-label="{c.day} {c.v ? format(c.v) : t('tanpa pengeluaran', 'no spending')}"
        onclick={() => ontap?.(c.d)}
      >{c.day}</button>
    {/each}
  </div>
  <div class="hm__legend bd-caption" aria-hidden="true">
    <span>{t('Sedikit', 'Less')}</span>
    {#each [1, 2, 3, 4, 5] as s (s)}<i style="background:color-mix(in srgb, var(--color-accent) {ALPHA[s]}%, var(--color-surface))"></i>{/each}
    <span>{t('Banyak', 'More')}</span>
  </div>
</div>

<style>
  .hm__head,
  .hm__grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .hm__head {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
    text-align: center;
    margin-bottom: 2px;
  }
  .hm__cell {
    min-height: var(--bd-touch);
    border: 0;
    border-radius: var(--radius-xs);
    font-size: var(--text-sm-size);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .hm__cell--today {
    outline: 2px solid var(--color-text);
    outline-offset: -2px;
  }
  .hm__legend {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    margin-top: var(--space-2);
  }
  .hm__legend i {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    display: inline-block;
  }
</style>
