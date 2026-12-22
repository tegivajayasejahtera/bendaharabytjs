<script lang="ts">
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import Bars from '$lib/charts/Bars.svelte';
  import { cycleMonthTotals } from '$lib/stores/selectors';
  import { monthsEndingAt } from './series';
  import { monthShort, formatCompact, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { haptic } from '$lib/motion/haptics';

  let { month }: { month: string } = $props();
  const months = $derived(monthsEndingAt(month, 12));
  const data = $derived(months.map((m) => ({ label: monthShort(Number(m.slice(5, 7))), title: formatMonth(m), a: cycleMonthTotals(m).income, b: cycleMonthTotals(m).expense })));
  let selected = $state<number | null>(null);
  const aria = $derived(t('Pemasukan dan pengeluaran 12 periode. ', 'Income and spending over 12 periods. ') + data.map((d) => d.title + t(': masuk ', ': in ') + formatCompact(d.a) + t(', keluar ', ', out ') + formatCompact(d.b)).join('; ') + '.');
  function long(i: number) {
    haptic('tick');
    void goto(base + '/riwayat?tab=statistik&m=' + months[i]);
  }
  $effect(() => {
    void month;
    selected = null;
  });
</script>

<section class="bd-card bd-card--pad" aria-label={t('Pemasukan dan pengeluaran', 'Income and spending')}>
  <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('Pemasukan dan pengeluaran', 'Income vs spending')}</h2>
  <Bars {data} highlight={11} bind:selected onlong={long} format={formatCompact} ariaLabel={aria} />
  <div class="bd-caption" style="display:flex;gap:var(--space-4);margin-top:var(--space-2)">
    <span><i class="sw" style="background:var(--color-success)"></i>{t('Pemasukan', 'Income')}</span>
    <span><i class="sw" style="background:var(--color-accent)"></i>{t('Pengeluaran', 'Spending')}</span>
    <span class="bd-spacer"></span><span>{t('Tekan lama pada batang untuk membuka periodenya', 'Hold to open the period')}</span>
  </div>
</section>

<style>
  .sw {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 6px;
  }
</style>
