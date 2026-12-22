<script lang="ts">
  import Line from '$lib/charts/Line.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { prevMonth } from '$domain/date.js';
  import { dailyNet, dailyIncome, cumulativeUpTo } from '$lib/features/stats/series';
  import { formatCompact, formatMoney, formatMonth, monthName } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  // Net cashflow: income minus expense per day, cumulated from day 1, so a day with more spending
  // than income pulls the line below zero (2026-12-11: "arus kas bukannya bisa minus").
  const month = $derived(ui.month);
  const prev = $derived(prevMonth(month));
  const curTx = $derived(ledger.txByMonth(month));
  const prevTx = $derived(ledger.txByMonth(prev));
  const cur = $derived(dailyNet(curTx, month));
  const old = $derived(dailyNet(prevTx, prev));
  const upto = $derived(month === session.currentMonth ? Number(session.today.slice(8, 10)) : month < session.currentMonth ? cur.length : 0);
  const curCum = $derived(cumulativeUpTo(cur, upto));
  const oldCum = $derived(cumulativeUpTo(old, old.length));
  const nowSum = $derived(curCum[Math.max(0, upto - 1)] ?? 0);
  const prevSame = $derived(oldCum[Math.min(old.length, Math.max(1, upto)) - 1] ?? 0);
  const nowIn = $derived(cumulativeUpTo(dailyIncome(curTx, month), upto)[Math.max(0, upto - 1)] ?? 0);
  const nowOut = $derived(nowIn - nowSum);
  const hasPrev = $derived(old.some((v) => v !== 0));
  const money = (n: number) => formatMoney(n, 'IDR', { compact: true, sign: true });
  const sentence = $derived(
    !hasPrev
      ? t('Belum ada catatan ', 'No records for ') + monthName(prev) + t(' untuk dibandingkan.', ' to compare.')
      : t('Arus kas ', 'Cash flow ') + monthName(month) + t(': ', ' ') + money(nowSum) + t('. Pada tanggal yang sama di ', ' · ') + monthName(prev) + t(': ', ' on the same date ') + money(prevSame) + '.'
  );
  const labels = $derived(Array.from({ length: cur.length }, (_, i) => String(i + 1)));
  const aria = $derived(
    t('Grafik arus kas bersih ', 'Net cash flow chart for ') + formatMonth(month) + ': ' + money(nowSum) + ' (' + t('masuk ', 'in ') + formatCompact(nowIn) + ', ' + t('keluar ', 'out ') + formatCompact(nowOut) + ').' +
      (hasPrev ? ' ' + monthName(prev) + t(' pada tanggal yang sama ', ' on the same date ') + money(prevSame) + '.' : '')
  );
</script>

<section class="bd-card bd-card--pad cf" aria-label={t('Arus kas', 'Cash flow')}>
  <div class="cf__head">
    <h2 class="bd-section-title">{t('Arus kas', 'Cash flow')}</h2>
    <p class="cf__sent" data-testid="cashflow-sentence">{sentence}</p>
  </div>
  <Line
    height={160}
    format={money}
    xLabels={labels}
    xTitles={labels.map((l) => l + ' ' + formatMonth(month, { short: true }))}
    labelEvery={7}
    ariaLabel={aria}
    zeroLine
    restartKey={month}
    series={[
      { id: 'prev', name: t('Bulan lalu', 'Last month'), values: oldCum.slice(0, cur.length), colour: 'var(--color-border-strong)', dashed: true, width: 2 },
      { id: 'cur', name: formatMonth(month, { short: true }), values: curCum, colour: 'var(--color-accent)', area: true }
    ]}
  />
  <div class="cf__legend bd-caption">
    <span><i style="background:var(--color-accent)"></i>{t('Bulan ini', 'This month')}</span>
    <span><i style="background:var(--color-border-strong)"></i>{t('Bulan lalu', 'Last month')}</span>
  </div>
</section>

<style>
  .cf__head {
    margin-bottom: var(--space-3);
  }
  .cf__sent {
    margin: var(--space-1) 0 0;
    font-size: var(--text-sm-size);
    color: var(--color-text-muted);
  }
  .cf__legend {
    display: flex;
    gap: var(--space-4);
    margin-top: var(--space-1);
  }
  .cf__legend i {
    display: inline-block;
    width: 10px;
    height: 3px;
    margin-right: 6px;
    vertical-align: middle;
  }
</style>
