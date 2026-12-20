<script lang="ts">
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { session } from '$lib/stores/session.svelte';
  import { budgetCycleFor, cycleMonthTotals } from '$lib/stores/selectors';
  import { formatDate, formatMonth, formatMoney } from '$lib/i18n/format';
  import { prevMonth } from '$domain/date.js';
  import { t } from '$lib/i18n/lang.svelte';

  const months = $derived.by(() => {
    const out: string[] = [];
    let m = session.currentMonth;
    for (let i = 0; i < 12; i++) {
      out.push(m);
      m = prevMonth(m);
    }
    return out;
  });
  const rows = $derived(months.map((m) => ({ m, period: budgetCycleFor(m).period, ...cycleMonthTotals(m) })));
  const max = $derived(Math.max(1, ...rows.map((r) => Math.max(r.income, r.expense))));
</script>

<div class="bd-card" data-testid="monthly">
  {#each rows as r (r.m)}
    <button type="button" class="bd-item row" data-testid="month-row" data-month={r.m} onclick={() => goto(base + '/riwayat?tab=statistik&m=' + r.m)}>
      <span class="bd-item__body" style="gap:var(--space-1)">
        <span class="bd-row" style="justify-content:space-between">
          <span class="bd-item__title" style="font-weight:600">{formatMonth(r.m, { short: true })} <span class="bd-caption bd-num">{formatDate(r.period.start, { short: true })} – {formatDate(r.period.end)}</span></span>
          <span class="bd-amount" style="font-weight:600;color:{r.net >= 0 ? 'var(--color-success-text)' : 'var(--color-error-text)'}">{formatMoney(r.net, 'IDR', { sign: true, compact: true })}</span>
        </span>
        <span class="bars" aria-hidden="true">
          <span class="bar inc" style="transform:scaleX({r.income / max})"></span>
          <span class="bar exp" style="transform:scaleX({r.expense / max})"></span>
        </span>
        <span class="bd-row" style="justify-content:space-between">
          <span class="bd-caption">{t('Pemasukan', 'Income')} <span class="bd-amount">{formatMoney(r.income, 'IDR', { compact: true })}</span></span>
          <span class="bd-caption">{t('Pengeluaran', 'Expense')} <span class="bd-amount">{formatMoney(r.expense, 'IDR', { compact: true })}</span></span>
        </span>
      </span>
    </button>
  {/each}
</div>

<style>
  .row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
  }
  .bars {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .bar {
    display: block;
    height: 6px;
    transform-origin: left;
    border-radius: var(--radius-xs);
    transition: transform 500ms var(--bd-ease-emph);
  }
  .inc {
    background: var(--color-success);
  }
  .exp {
    background: var(--color-accent);
  }
</style>