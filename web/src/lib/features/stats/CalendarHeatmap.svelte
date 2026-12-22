<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { session } from '$lib/stores/session.svelte';
  import { budgetCycleFor, cycleTransactions } from '$lib/stores/selectors';
  import { formatCompact, formatDate, weekdayNames } from '$lib/i18n/format';
  import { isoWeekday } from '$domain/date.js';
  import { t } from '$lib/i18n/lang.svelte';
  import { datesInRange } from './series';

  let { month }: { month: string } = $props();
  const cycle = $derived(budgetCycleFor(month));
  const period = $derived(cycle.period);
  const dates = $derived(datesInRange(period.start, period.end));
  const daily = $derived.by(() => {
    const m = new Map<string, number>();
    for (const tx of cycleTransactions(month)) {
      if (tx.kind !== 'expense') continue;
      m.set(tx.date, (m.get(tx.date) ?? 0) + tx.base_amount);
    }
    return m;
  });
  const values = $derived(dates.map((d) => daily.get(d) ?? 0));
  const max = $derived(Math.max(0, ...values));
  const maxIdx = $derived(values.indexOf(max));
  const maxDate = $derived(max > 0 && maxIdx >= 0 ? dates[maxIdx] : '');
  const offset = $derived(isoWeekday(period.start) - 1);
  const weekdays = $derived(weekdayNames(true));
  const ALPHA = [0, 14, 30, 48, 68, 88];
  function step(v: number): number {
    if (v <= 0 || max <= 0) return 0;
    return Math.max(1, Math.min(5, Math.ceil((v / max) * 5)));
  }
  function cellBg(v: number): string {
    const s = step(v);
    return s ? 'color-mix(in srgb, var(--color-accent) ' + ALPHA[s] + '%, var(--color-surface))' : 'var(--color-surface-sunken)';
  }
  function cellColor(v: number): string {
    return step(v) >= 4 ? 'var(--color-text-inverse)' : 'var(--color-text)';
  }
  function openDay(d: string): void {
    void goto(base + '/riwayat?tab=harian&m=' + d.slice(0, 7) + '&d=' + d);
  }
  const aria = $derived(
    t('Pengeluaran harian dari ', 'Daily spending ') +
      formatDate(period.start, { short: true }) + t(' sampai ', ' – ') + formatDate(period.end) + t('.', '') +
      (max > 0 ? t(' Pengeluaran tertinggi pada ', ', highest ') + formatDate(maxDate, { short: true }) + t(': ', ' at ') + formatCompact(max) + t('.', '') : '')
  );
</script>

<section class="bd-card bd-card--pad" aria-label={t('Peta pengeluaran harian', 'Period spending heatmap')}>
  <div class="ch__head">
    <h2 class="bd-section-title">{t('Peta pengeluaran harian', 'Spending heatmap')}</h2>
    <span class="bd-caption bd-num">{formatDate(period.start, { short: true })} – {formatDate(period.end)}</span>
  </div>
  <div class="ch__hm" role="group" aria-label={aria}>
    <div class="ch__weekdays" aria-hidden="true">
      {#each weekdays as w (w)}<span>{w}</span>{/each}
    </div>
    <div class="ch__grid">
      {#each Array(offset) as _, i (i)}<span></span>{/each}
      {#each dates as d, i (d)}
        {@const v = values[i]}
        <button
          type="button"
          class="ch__cell"
          class:ch__cell--today={d === session.today}
          style="background:{cellBg(v)};color:{cellColor(v)}"
          aria-label={formatDate(d) + (v > 0 ? ', ' + formatCompact(v) : ', ' + t('tanpa pengeluaran', 'no spending'))}
          title={formatDate(d)}
          onclick={() => openDay(d)}
        >{Number(d.slice(8, 10))}</button>
      {/each}
    </div>
    <div class="ch__legend bd-caption" aria-hidden="true">
      <span>{t('Sedikit', 'Less')}</span>
      {#each [1, 2, 3, 4, 5] as s (s)}<i style="background:color-mix(in srgb, var(--color-accent) {ALPHA[s]}%, var(--color-surface))"></i>{/each}
      <span>{t('Banyak', 'More')}</span>
    </div>
  </div>
  <p class="bd-caption" style="margin:var(--space-2) 0 0">
    {max > 0
      ? t('Pengeluaran harian tertinggi: ' + formatCompact(max) + ' pada ' + formatDate(maxDate, { short: true }) + '.', 'Highest spending: ' + formatDate(maxDate, { short: true }) + ', ' + formatCompact(max) + '.')
      : t('Belum ada pengeluaran di periode ini.', 'No spending in this period yet.')}
  </p>
</section>

<style>
  .ch__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
  .ch__weekdays,
  .ch__grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 2px;
  }
  .ch__weekdays {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
    text-align: center;
    margin-bottom: 2px;
  }
  .ch__cell {
    min-height: var(--bd-touch);
    border: 0;
    border-radius: var(--radius-xs);
    font-size: var(--text-sm-size);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .ch__cell--today {
    outline: 2px solid var(--color-text);
    outline-offset: -2px;
  }
  .ch__cell:focus-visible {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
  .ch__legend {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    margin-top: var(--space-2);
  }
  .ch__legend i {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    display: inline-block;
  }
</style>
