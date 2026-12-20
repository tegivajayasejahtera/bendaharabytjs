<script lang="ts">
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { weekdayNames, formatShort, formatDate, formatMoney, weekdayOf } from '$lib/i18n/format';
  import { lastDayOfMonth } from '$domain/date.js';
  import { hswipe } from '$lib/motion/gestures';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import TxList from './TxList.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  let selected = $state<string | null>(null);
  let dragX = $state(0);

  $effect(() => {
    void month;
    selected = null;
  });

  const cells = $derived.by(() => {
    const [y, m] = month.split('-').map(Number);
    const days = lastDayOfMonth(y, m);
    const lead = weekdayOf(month + '-01') - 1;
    const exp = new Map<string, number>();
    const inc = new Map<string, number>();
    for (const tx of ledger.txByMonth(month)) {
      if (tx.kind === 'expense') exp.set(tx.date, (exp.get(tx.date) ?? 0) + tx.base_amount);
      else if (tx.kind === 'income') inc.set(tx.date, (inc.get(tx.date) ?? 0) + tx.base_amount);
    }
    const vals = [...exp.values()].sort((a, b) => a - b);
    const step = (v: number) => {
      if (!v || !vals.length) return 0;
      const idx = vals.findIndex((x) => x >= v);
      return Math.min(5, Math.max(1, Math.ceil(((idx + 1) / vals.length) * 5)));
    };
    const out: ({ day: number; date: string; exp: number; inc: number; heat: number } | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) {
      const date = month + '-' + String(d).padStart(2, '0');
      const e = exp.get(date) ?? 0;
      out.push({ day: d, date, exp: e, inc: inc.get(date) ?? 0, heat: step(e) });
    }
    return out;
  });
  const dayTotal = $derived(selected ? (cells.find((c) => c?.date === selected)?.exp ?? 0) : 0);
  const weekdays = $derived(weekdayNames(true));

  function swipe(dir: 'left' | 'right') {
    ui.setMonth(dir === 'left' ? ui.nextMonth : ui.prevMonth);
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <div
    class="bd-card cal" use:hswipe={{ onSwipe: swipe, onDrag: (dx) => (dragX = dx), onEnd: () => (dragX = 0) }}
    style="transform:translateX({dragX}px);{dragX === 0 && !isReduced() ? 'transition:transform 200ms var(--bd-ease-out)' : ''}" data-testid="calendar"
  >
    <div class="head">
      {#each weekdays as w (w)}<span class="bd-caption">{w}</span>{/each}
    </div>
    <div class="grid">
      {#each cells as c, i (i)}
        {#if c}
          <button
            type="button" class="cell" aria-pressed={selected === c.date} aria-label="{formatDate(c.date)}{c.exp ? t(', pengeluaran ', ', spending ') + formatMoney(c.exp, 'IDR') : ''}"
            style="--heat:{c.heat * 14}%" class:today={c.date === session.today} data-testid="cal-cell" data-date={c.date} data-expense={c.exp}
            onclick={() => (selected = selected === c.date ? null : c.date)}
          >
            <span class="d">{c.day}</span>
            <span class="e">{c.exp ? formatShort(c.exp) : ''}</span>
            {#if c.inc}<span class="dot" aria-hidden="true"></span>{/if}
          </button>
        {:else}
          <span></span>
        {/if}
      {/each}
    </div>
  </div>

  {#if selected}
    <div class="bd-row" style="justify-content:space-between">
      <h3 class="bd-section-title" style="font-size:var(--text-body-size)">{formatDate(selected, { weekday: true })}</h3>
      <span class="bd-caption">{t('Pengeluaran', 'Spending')} {formatMoney(dayTotal, 'IDR')}</span>
    </div>
    <TxList {month} dayFilter={selected} compactHeader />
  {:else}
    <p class="bd-caption" style="text-align:center">{t('Ketuk tanggal untuk melihat catatannya.', 'Tap a date to see its entries.')}</p>
  {/if}
</div>

<style>
  .cal {
    padding: var(--space-3);
    touch-action: pan-y;
  }
  .head,
  .grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
  }
  .head span {
    text-align: center;
    padding-bottom: var(--space-2);
  }
  .cell {
    position: relative;
    min-height: 52px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 2px;
    padding: 4px 0;
    background: color-mix(in srgb, var(--color-accent) var(--heat), var(--color-surface));
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: var(--color-text);
  }
  .cell[aria-pressed='true'] {
    border-color: var(--color-accent);
  }
  .cell.today .d {
    outline: 2px solid var(--color-accent);
    outline-offset: 1px;
    border-radius: var(--radius-full);
    min-width: 22px;
    text-align: center;
  }
  .d {
    font-size: var(--text-sm-size);
    font-weight: 500;
    line-height: 20px;
  }
  .e {
    font-size: 10px;
    line-height: 1;
    color: var(--color-text-muted);
    font-variant-numeric: tabular-nums;
  }
  .dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 6px;
    height: 6px;
    border-radius: var(--radius-full);
    background: var(--color-success);
  }
</style>
