<script lang="ts">
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import CategoryDonut from './CategoryDonut.svelte';
  import IncomeExpenseBars from './IncomeExpenseBars.svelte';
  import CategoryTrend from './CategoryTrend.svelte';
  import CalendarHeatmap from './CalendarHeatmap.svelte';
  import ByPerson from './ByPerson.svelte';
  import ByAccount from './ByAccount.svelte';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { budgetCycleFor, cycleMonthTotals, cycleTransactions } from '$lib/stores/selectors';
  import { prevMonth } from '$domain/date.js';
  import { average, percentDiff } from './series';
  import { formatCompact, formatDate, monthName } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  const cycle = $derived(budgetCycleFor(month));
  const period = $derived(cycle.period);
  const count = $derived(cycleTransactions(month).filter((t) => t.kind === 'expense' || t.kind === 'income').length);
  const expense = $derived(cycleMonthTotals(month).expense);
  const avg3 = $derived.by(() => {
    const ms: string[] = [];
    let m = month;
    for (let i = 0; i < 3; i++) {
      m = prevMonth(m);
      ms.push(m);
    }
    return average(ms.map((x) => cycleMonthTotals(x).expense));
  });
  const diff = $derived(percentDiff(expense, avg3));
  const sentence = $derived(
    t(
      monthName(month) + ': pengeluaran ' + formatCompact(expense) +
        (diff == null ? '.' : diff === 0 ? ', sama dengan rata-rata 3 bulan.' : ', ' + Math.abs(diff) + '% di ' + (diff < 0 ? 'bawah' : 'atas') + ' rata-rata 3 bulan.'),
      monthName(month) + ': spending ' + formatCompact(expense) +
        (diff == null ? '.' : diff === 0 ? ', same as the 3-month average.' : ', ' + Math.abs(diff) + '% ' + (diff < 0 ? 'below' : 'above') + ' the 3-month average.')
    )
  );
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <div class="sv__period">
    <div style="display:flex;flex-direction:column;gap:2px">
      <span class="bd-caption">{t('Periode gajian', 'Payday period')}</span>
      <span class="bd-caption bd-num">{formatDate(period.start, { short: true })} – {formatDate(period.end)}</span>
    </div>
    <MonthSwitcher value={month} onchange={(m) => ui.setMonth(m)} />
  </div>
  {#if count < 5}
    <EmptyState icon="chart-bar" title={t('Statistik belum tersedia', 'Statistics appear once there are entries')} body={t('Statistik muncul setelah ada minimal 5 transaksi pada periode ini.', 'At least 5 transactions are needed in this period.')} actionLabel={t('Catat transaksi', 'Record transaction')} onaction={() => ui.openAdd()} />
  {:else}
    <p class="bd-display sv__sentence">{sentence}</p>
    <CategoryDonut {month} />
    <IncomeExpenseBars {month} />
    <CategoryTrend {month} />
    <CalendarHeatmap {month} />
    <ByPerson {month} />
    <ByAccount {month} />
  {/if}
</div>

<style>
  .sv__period {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .sv__sentence {
    margin: 0;
    font-size: var(--text-h4-size);
    line-height: var(--text-h4-line);
    font-weight: 600;
  }
</style>
