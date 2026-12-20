<script lang="ts">
  import { base } from '$app/paths';
  import CountUp from '$lib/ui/CountUp.svelte';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import { assetsTotal, monthTotals } from '$lib/stores/selectors';
  import { ui } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { hswipe } from '$lib/motion/gestures';
  import { formatMoney, formatCompact, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { lastDayOfMonth } from '$domain/date.js';

  // The big number is total aset (semua akun aset, termasuk yang diarsipkan) for the period in
  // the picker above it: a past month shows that month's closing balance, the current (or a future)
  // month shows today.
  /** Last day of the selected month as YYYY-MM-DD (past periods, not future). */
  const totalDate = $derived(
    ui.month < session.currentMonth
      ? ui.month + '-' + String(lastDayOfMonth(Number(ui.month.slice(0, 4)), Number(ui.month.slice(5, 7)))).padStart(2, '0')
      : session.today
  );
  const total = $derived(assetsTotal(totalDate));
  const mt = $derived(monthTotals(ui.month));
  let dx = $state(0);
  const compact = (n: number) => formatCompact(n);
  const period = $derived(formatMonth(ui.month));
  // Deep links carry ?m= when another month is selected so riwayat/statistik open the same period
  // (lead, 2026-12-11); the current month keeps the plain URL.
  const monthQuery = $derived(ui.month === session.currentMonth ? '' : '&m=' + ui.month);
</script>

<section class="hero" aria-label={t('Ringkasan saldo', 'Balance summary')} use:hswipe={{ onSwipe: (d) => ui.setMonth(d === 'left' ? ui.nextMonth : ui.prevMonth), onDrag: (x) => (dx = x), onEnd: () => (dx = 0) }} style="transform:translateX({isReduced() ? 0 : dx}px);transition:{dx === 0 ? 'transform 200ms var(--bd-ease-out)' : 'none'}">
  <div class="hero__main" role="group" aria-label={t('Total aset, periode ', 'Total assets, period ') + period}>
    <MonthSwitcher variant="caption" value={ui.month} onchange={(m) => ui.setMonth(m)} />
    <span class="bd-caption">{t('Total aset', 'Total assets')}</span>
    <CountUp class="bd-hero-num" value={total} format={(n) => formatMoney(n, 'IDR')} />
  </div>
  <div class="hero__stats" role="group" aria-label={t('Arus kas ', 'Cash flow ') + period}>
    <a class="hero__stat" href="{base}/riwayat?jenis=income{monthQuery}" aria-label={t('Pemasukan ', 'Income ') + period + ': ' + formatMoney(mt.income)}>
      <span class="bd-caption">{t('Pemasukan', 'Income')}</span>
      <CountUp class="hero__v hero__v--in" value={mt.income} format={compact} />
    </a>
    <a class="hero__stat" href="{base}/riwayat?jenis=expense{monthQuery}" aria-label={t('Pengeluaran ', 'Expenses ') + period + ': ' + formatMoney(mt.expense)}>
      <span class="bd-caption">{t('Pengeluaran', 'Expenses')}</span>
      <CountUp class="hero__v" value={mt.expense} format={compact} />
    </a>
    <a class="hero__stat" href="{base}/riwayat?tab=statistik{monthQuery}" aria-label={t('Selisih ', 'Difference ') + period + ': ' + formatMoney(mt.net, 'IDR', { sign: true })}>
      <span class="bd-caption">{t('Selisih', 'Difference')}</span>
      <CountUp class="hero__v {mt.net < 0 ? 'hero__v--neg' : ''}" value={mt.net} format={(n) => (n > 0 ? '+' : '') + compact(n)} />
    </a>
  </div>
</section>

<style>
  .hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .hero__main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: var(--bd-touch);
  }
  .hero__stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-3);
    padding-top: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .hero__stat {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    min-height: var(--bd-touch);
    color: inherit;
    text-decoration: none;
    border-radius: var(--radius-sm);
  }
  .hero__stat:active {
    opacity: 0.72;
  }
  .hero :global(.hero__v) {
    font-family: var(--font-display);
    font-size: var(--text-h5-size);
    font-weight: 600;
    line-height: var(--text-h5-line);
    white-space: nowrap;
  }
  .hero :global(.hero__v--in) {
    color: var(--color-success-text);
  }
  .hero :global(.hero__v--neg) {
    color: var(--color-error-text);
  }
</style>
