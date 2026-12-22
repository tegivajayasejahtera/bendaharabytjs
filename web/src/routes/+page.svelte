<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import Sparkline from '$lib/charts/Sparkline.svelte';
  import RecentList from '$lib/features/dashboard/RecentList.svelte';
  import DueList from '$lib/features/dashboard/DueList.svelte';
  import GoalsPeek from '$lib/features/dashboard/GoalsPeek.svelte';
  import { startFeatureWatchers } from '$lib/features/dashboard/watchers.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { wealth } from '$lib/stores/wealth.svelte';
  import { balanceBase, budgetCycleFor, budgetSummaryCycle, cashTotal, dueList, healthNow, netWorthCombined, periodTotals, safeToSpendNow, showRemainingEnabled, warnBeforeOverEnabled } from '$lib/stores/selectors';
  import { formatCompact, formatDate, formatMoney, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import { lastDayOfMonth } from '$domain/date.js';

  onMount(() => {
    startFeatureWatchers();
  });

  const month = $derived(ui.month);
  const cycle = $derived(budgetCycleFor(month));
  const periodLabel = $derived(formatMonth(month));
  const baseCur = $derived(session.me?.ledger.base_currency ?? 'IDR');
  const monthQuery = $derived(month === session.currentMonth ? '' : '&m=' + month);
  const isCurrent = $derived(cycle.isCurrent);
  const period = $derived(cycle.period);
  const periodIsActive = $derived(session.today >= period.start && session.today <= period.end);
  const periodSub = $derived(formatDate(period.start, { short: true }) + ' – ' + formatDate(period.end));
  const safeNow = $derived(safeToSpendNow());

  const totalDate = $derived(
    month < session.currentMonth
      ? month + '-' + String(lastDayOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))).padStart(2, '0')
      : session.today
  );
  const total = $derived(cashTotal(totalDate));
  const mt = $derived(isCurrent ? safeNow.totals : periodTotals(month));

  const budgets = $derived(budgetSummaryCycle(cycle.monthKey));
  const btot = $derived(budgets.totals);
  const budgeted = $derived(budgets.items.filter((i) => i.available != null));
  const hasBudget = $derived(budgeted.length > 0 && btot.available > 0);
  const budgetPct = $derived(btot.available > 0 ? btot.spent / btot.available : 0);
  const budgetStatus = $derived<'ok' | 'warn' | 'over'>(budgetPct > 1 ? 'over' : budgetPct >= 0.8 ? 'warn' : 'ok');
  const showRemaining = $derived(showRemainingEnabled());
  const warnOn = $derived(warnBeforeOverEnabled());
  const budgetMeterStatus = $derived(warnOn ? budgetStatus : 'accent');
  const budgetPrimaryLabel = $derived(showRemaining ? (btot.remaining < 0 ? t('Lewat anggaran', 'Over budget') : t('Sisa anggaran', 'Budget remaining')) : t('Terpakai', 'Used'));
  const budgetPrimaryValue = $derived(showRemaining ? Math.abs(btot.remaining) : btot.spent);
  const budgetPrimaryNeg = $derived(showRemaining && btot.remaining < 0);
  const budgetSecondaryLabel = $derived(showRemaining ? t('Terpakai', 'Spent') : (btot.remaining < 0 ? t('Lewat anggaran', 'Over budget') : t('Sisa anggaran', 'Budget remaining')));
  const budgetSecondaryValue = $derived(showRemaining ? btot.spent : Math.abs(btot.remaining));
  const budgetSecondaryNeg = $derived(!showRemaining && btot.remaining < 0);
  const daysLeft = $derived(periodIsActive ? period.daysAfterToday + 1 : 0);
  const perDay = $derived(hasBudget && periodIsActive && daysLeft > 0 ? Math.max(0, Math.floor(btot.remaining / daysLeft)) : null);
  const topBudgets = $derived([...budgeted].sort((a, b) => b.pct - a.pct).slice(0, 4));
  const catName = (id: string) => ledger.category(id)?.name ?? t('Kategori', 'Category');
  const ACCOUNT_KIND_EN: Record<string, string> = {
    cash: 'Cash', bank: 'Bank', ewallet: 'Digital wallet', credit_card: 'Credit card', loan_payable: 'Debt', loan_receivable: 'Receivable'
  };
  const accountKind = (kind: string) => {
    const id = ACCOUNT_KIND_LABEL[kind as keyof typeof ACCOUNT_KIND_LABEL] ?? kind;
    return t(id, ACCOUNT_KIND_EN[kind] ?? id);
  };

  const wallets = $derived(
    ledger.accounts
      .filter((a) => !a.archived && ['cash', 'bank', 'ewallet', 'credit_card'].includes(a.kind))
      .sort((a, b) => Number(b.include_in_total) - Number(a.include_in_total) || a.sort - b.sort)
      .slice(0, 5)
      .map((a) => ({ a, bal: balanceBase(a.id) }))
  );

  const nw = $derived(netWorthCombined(12));
  const nwNow = $derived(nw.length ? nw[nw.length - 1] : { date: session.today, accountsAssets: 0, fixed: 0, investments: 0, assets: 0, liabilities: 0, net: 0, estimated: false, fixedAvailable: false, investmentAvailable: false });
  const nwPrev = $derived(nw.length > 1 ? nw[nw.length - 2] : null);
  const nwDelta = $derived(nwPrev ? nwNow.net - nwPrev.net : 0);
  const nwValues = $derived(nw.map((p) => p.net));
  const nwEstimated = $derived(nw.some((p) => p.estimated));
  const nwPrevEstimated = $derived(nw.length > 1 ? nw[nw.length - 2].estimated : false);
  const nwDeltaText = $derived(nwDelta === 0 ? t('Sama seperti bulan lalu', 'Unchanged from last month') : (nwDelta > 0 ? '+' : '') + formatMoney(nwDelta, baseCur) + ' ' + t('dari bulan lalu', 'from last month') + (nwPrevEstimated ? ' (' + t('perkiraan', 'estimate') + ')' : ''));
  const wealthPending = $derived(!wealth.loaded);
  const wealthPartial = $derived(wealth.loaded && (!wealth.fixedAvailable || !wealth.investmentAvailable));

  // Shared v3 health score for the active payday cycle (savings, debt, emergency fund, budget adherence).
  const healthInfo = $derived(healthNow());
  const healthHasData = $derived(mt.income > 0 || mt.expense > 0 || hasBudget);
  const health = $derived(healthHasData ? Math.round(healthInfo.score) : 0);
  const HEALTH_LABEL: Record<string, [string, string]> = {
    'Sehat': ['Sehat', 'Healthy'],
    'Cukup': ['Cukup', 'Fair'],
    'Perlu perhatian': ['Perlu perhatian', 'Needs attention'],
    'Kritis': ['Kritis', 'Critical']
  };
  const healthLabel = $derived.by(() => {
    if (!healthHasData) return t('Belum ada data', 'No data yet');
    const label = String(healthInfo.label);
    const pair = HEALTH_LABEL[label];
    return pair ? t(pair[0], pair[1]) : label;
  });
  const healthStatus = $derived<'ok' | 'warn' | 'over'>(health >= 70 ? 'ok' : health >= 45 ? 'warn' : 'over');

  const expenseRatio = $derived(mt.income > 0 ? Math.round((mt.expense / mt.income) * 100) : null);
  const hasDue = $derived(dueList(session.today, 7).length > 0);
  const empty = $derived(ledger.transactions.length === 0);
</script>

<svelte:head><title>{t(pageTitle('Beranda'), 'Bendahara — Home')}</title></svelte:head>

{#if !ledger.ready}
  <div class="bd-page" aria-hidden="true">
    <Skeleton variant="title" width="60%" />
    <Skeleton variant="block" height="160px" />
    <Skeleton variant="text" />
    <Skeleton variant="text" width="80%" />
  </div>
{:else}
  <div class="bd-page dash">
    <div class="dash__top">
      <section class="dash-hero" aria-label={t('Saldo tercatat untuk periode ', 'Recorded balance for ') + periodLabel}>
        <div class="dash-hero__head">
          <span class="dash-hero__eyebrow">{t('Saldo tercatat', 'Recorded balance')}</span>
          <MonthSwitcher variant="caption" value={month} onchange={(m) => ui.setMonth(m)} />
        </div>
        <div class="dash-hero__num">
          <CountUp value={total} format={(n) => formatMoney(n, baseCur)} />
        </div>
        <p class="dash-hero__sub">
          {month < session.currentMonth
            ? t('Posisi akhir ', 'Closing balance ') + periodLabel
            : t('Periode ', 'Period ') + periodSub + ' · ' + t('kas, bank, dan dompet', 'cash, bank, and wallets')}
        </p>
        <div class="dash-hero__actions">
          <button type="button" class="dash-hero__cta dash-hero__cta--primary" onclick={() => ui.openAdd()}>
            <Icon name="plus" size="sm" /> {t('Catat', 'Record')}
          </button>
          <button type="button" class="dash-hero__cta" onclick={() => ui.openAdd({ kind: 'transfer' })}>
            <Icon name="arrow-right-left" size="sm" /> {t('Transfer', 'Transfer')}
          </button>
        </div>
      </section>

      <section class="dash-net bd-card" aria-label={t('Kekayaan bersih', 'Net worth')}>
        <div class="dash-cardhead">
          <h2 class="dash-cardtitle">{t('Kekayaan bersih', 'Net worth')}</h2>
          <a class="dash-link" href="{base}/kekayaan">{t('Detail', 'Details')} <Icon name="chevron-right" size="sm" /></a>
        </div>
        <div class="dash-net__value bd-num">{formatMoney(nwNow.net, baseCur)}</div>
        <div class="dash-net__trend" class:is-up={nwDelta > 0} class:is-down={nwDelta < 0}>
          {#if nwDelta !== 0}<Icon name={nwDelta > 0 ? 'trending-up' : 'trending-down'} size="sm" />{/if}
          <span>{nwDeltaText}</span>
          {#if nwValues.length > 1}
            <span class="dash-net__spark"><Sparkline values={nwValues} width={92} height={28} ariaLabel={t('Perubahan kekayaan bersih dalam 12 bulan', 'Net worth trend over 12 months')} /></span>
          {/if}
        </div>
        {#if wealthPending || wealthPartial || nwEstimated}
          <p class="dash-net__note" role="status">
            {#if wealthPending}{t('Memuat aset tetap & investasi…', 'Loading fixed assets & investments…')}
            {:else if wealthPartial}{t('Sebagian aset tetap atau investasi belum dimuat. Angka belum lengkap.', 'Some fixed assets/investments could not load; totals are incomplete.')}
            {:else}{t('Grafik memakai perkiraan penyusutan aset tetap dan nilai investasi saat ini.', 'Trend estimates fixed-asset depreciation and uses current investment value.')}{/if}
          </p>
        {/if}
        <div class="dash-net__rows">
          <div><span>{t('Aset', 'Assets')}</span><strong class="bd-num">{formatMoney(nwNow.assets, baseCur)}</strong></div>
          <div><span>{t('Kewajiban', 'Liabilities')}</span><strong class="bd-num">{formatMoney(nwNow.liabilities, baseCur)}</strong></div>
        </div>
        <div class="dash-health">
          <div class="dash-health__head">
            <span>{t('Skor kesehatan', 'Health score')}</span>
            <strong class="bd-num">{health} / 100</strong>
          </div>
          <Meter value={health} max={100} status={healthStatus} label={t('Skor kesehatan keuangan', 'Financial health score')} />
          <span class="dash-health__hint">{healthLabel}{healthHasData ? t(' · dari arus kas, utang, dana darurat, anggaran, dan kekayaan', ' · calculated from cash flow, debt, emergency fund, budgets & wealth') : t(' · catat transaksi atau buat anggaran untuk melihat skor', ' · record transactions or a budget to see your score')}</span>
        </div>
      </section>
    </div>

    <div class="dash-kpis">
      <a class="dash-kpi" href="{base}/riwayat?jenis=expense{monthQuery}">
        <span class="dash-kpi__top"><Disc icon="trending-down" colour="cat-6" /><span class="dash-kpi__label">{t('Pengeluaran', 'Expenses')}</span></span>
        <span class="dash-kpi__value"><CountUp value={mt.expense} format={(n) => formatMoney(n, baseCur, { compact: true })} /></span>
        <span class="dash-kpi__hint">{expenseRatio !== null ? expenseRatio + '% ' + t('dari pemasukan', 'of income') : t('Belum ada pemasukan bulan ini', 'No income yet this month')}</span>
      </a>
      <a class="dash-kpi" href="{base}/riwayat?jenis=income{monthQuery}">
        <span class="dash-kpi__top"><Disc icon="trending-up" colour="cat-2" /><span class="dash-kpi__label">{t('Pemasukan', 'Income')}</span></span>
        <span class="dash-kpi__value"><CountUp value={mt.income} format={(n) => formatMoney(n, baseCur, { compact: true })} /></span>
        <span class="dash-kpi__hint">{periodLabel}</span>
      </a>
      <a class="dash-kpi" href="{base}/riwayat?tab=statistik{monthQuery}">
        <span class="dash-kpi__top"><Disc icon="arrow-right-left" colour="cat-3" /><span class="dash-kpi__label">{t('Arus bersih', 'Net flow')}</span></span>
        <span class="dash-kpi__value" class:is-neg={mt.net < 0}><CountUp value={mt.net} format={(n) => (n > 0 ? '+' : '') + formatMoney(n, baseCur, { compact: true })} /></span>
        <span class="dash-kpi__hint">{mt.net >= 0 ? t('Surplus bulan ini', 'Surplus this month') : t('Defisit bulan ini', 'Deficit this month')}</span>
      </a>
    </div>

    {#if isCurrent && safeNow.budget.available > 0}
      <section class="dash-safe bd-card" aria-label={t('Aman dibelanjakan', 'Safe to spend')}>
        <div class="dash-safe__main">
          <span class="dash-panel__label">{t('Aman dibelanjakan', 'Safe to spend')}</span>
          <strong class="bd-num">{formatMoney(safeNow.safePerDay, baseCur)}<span>/{t('hari', 'day')}</span></strong>
          <span class="dash-safe__hint">{t('Sisa', 'Remaining')} {safeNow.daysLeft} {safeNow.daysLeft === 1 ? t('hari', 'day') : t('hari', 'days')} · {t('anggaran', 'budget')} {formatMoney(safeNow.budget.remaining, baseCur)}</span>
        </div>
        <div class="dash-safe__side">
          <div><span class="dash-panel__label">{t('Proyeksi pengeluaran', 'Projected spending')}</span><strong class="bd-num">{formatMoney(safeNow.projectedExpense, baseCur)}</strong></div>
          <div><span class="dash-panel__label">{t('Perkiraan sisa', 'Projected remaining')}</span><strong class="bd-num" class:is-neg={safeNow.projectedRemaining < 0}>{formatMoney(safeNow.projectedRemaining, baseCur)}</strong></div>
          {#if warnOn && safeNow.budget.overBudget}
            <p class="dash-safe__warn"><Icon name="warning" size="sm" /> {t('Pengeluaran periode ini melebihi anggaran sebesar', 'This period’s spending is over budget by')} {formatMoney(safeNow.budget.overspend || 0, baseCur)}.</p>
          {:else if warnOn && safeNow.status === 'warn'}
            <p class="dash-safe__warn"><Icon name="warning" size="sm" /> {t('Pengeluaran sudah melebihi', 'More than')} {Math.round(safeNow.budget.percentUsed * 100)}% {t('dari anggaran.', 'of the budget is used.')}</p>
          {/if}
        </div>
      </section>
    {/if}

    <div class="dash-grid">
      <section class="bd-card dash-panel" aria-label={t('Anggaran periode ini', 'Budget for this period')}>
        <div class="dash-cardhead">
          <h2 class="dash-cardtitle">{t('Anggaran', 'Budget')}</h2>
          <a class="dash-link" href="{base}/anggaran">{t('Atur', 'Set up')} <Icon name="chevron-right" size="sm" /></a>
        </div>
        {#if hasBudget}
          <div class="dash-budget__top">
            <div>
              <span class="dash-panel__label">{budgetPrimaryLabel}</span>
              <strong class="dash-panel__value bd-num" class:is-neg={warnOn && budgetPrimaryNeg}>{formatMoney(budgetPrimaryValue, baseCur)}</strong>
            </div>
            <div class="dash-budget__right">
              <span class="dash-panel__label">{t('Dari batas', 'Of limit')}</span>
              <strong class="dash-panel__sub bd-num">{formatMoney(btot.available, baseCur)}</strong>
            </div>
          </div>
          <Meter value={btot.spent} max={btot.available} status={budgetMeterStatus} label={t('Anggaran terpakai ', 'Budget used: ') + Math.round(budgetPct * 100) + t(' persen', '%')} />
          <div class="dash-budget__stats">
            <div>
              <span class="dash-panel__label">{budgetSecondaryLabel}</span>
              <strong class="bd-num" class:is-neg={warnOn && budgetSecondaryNeg}>{formatMoney(budgetSecondaryValue, baseCur)}</strong>
            </div>
            <div>
              <span class="dash-panel__label">{t('Tersedia per hari', 'Available / day')}</span>
              <strong class="bd-num">{perDay !== null ? formatCompact(perDay) : '—'}</strong>
            </div>
            <div>
              <span class="dash-panel__label">{t('Terpakai', 'Used')}</span>
              <strong class="bd-num">{Math.round(budgetPct * 100)}%</strong>
            </div>
          </div>
          {#if topBudgets.length}
            <div class="dash-brows">
              {#each topBudgets as it (it.category_id)}
                <a class="dash-brow" href="{base}/anggaran/{it.category_id}">
                  <span class="dash-brow__head">
                    <span class="dash-brow__name">{catName(it.category_id)}</span>
                    <span class="dash-brow__amt bd-num">{formatCompact(it.spent)} / {formatCompact(it.available ?? 0)}</span>
                  </span>
                  <Meter value={it.spent} max={it.available ?? 0} status={warnOn && it.status !== 'none' ? it.status : 'accent'} label={catName(it.category_id) + ' ' + t('terpakai', 'used')} />
                </a>
              {/each}
            </div>
          {/if}
        {:else}
          <p class="dash-quiet">{t('Belum ada anggaran untuk', 'No budget yet for')} {periodLabel}. {t('Tetapkan batas pengeluaran per kategori.', 'Set a limit per category to keep spending under control.')}</p>
          <Button variant="secondary" href="{base}/anggaran" icon="plus">{t('Buat anggaran', 'Create a budget')}</Button>
        {/if}
      </section>

      <section class="bd-card dash-panel dash-wallets" aria-label={t('Dompet', 'Wallets')}>
        <div class="dash-cardhead">
          <h2 class="dash-cardtitle">{t('Dompet', 'Wallets')}</h2>
          <a class="dash-link" href="{base}/akun">{t('Kelola', 'Manage')} <Icon name="chevron-right" size="sm" /></a>
        </div>
        {#if wallets.length}
          <div class="dash-wallets__list">
            {#each wallets as w (w.a.id)}
              <a class="bd-item" href="{base}/akun/{w.a.id}">
                <Disc icon={w.a.icon || 'wallet'} colour={w.a.colour} />
                <span class="bd-item__body">
                  <span class="bd-item__title">{w.a.name}</span>
                  <span class="bd-item__sub">{accountKind(w.a.kind)}</span>
                </span>
                <span class="bd-item__value bd-num">{w.bal === null ? '—' : formatMoney(w.bal, baseCur)}</span>
              </a>
            {/each}
          </div>
        {:else}
          <p class="dash-quiet">{t('Belum ada dompet. Tambah dompet pertama untuk mulai mencatat saldo.', 'No wallets yet. Add your first account to start tracking balances.')}</p>
          <Button variant="secondary" href="{base}/akun" icon="plus">{t('Tambah dompet', 'Add a wallet')}</Button>
        {/if}
      </section>
    </div>

    {#if empty}
      <EmptyState
        icon="receipt"
        title={t('Belum ada catatan', 'No records yet')}
        body={t('Catat pengeluaran atau pemasukan pertama untuk mulai mengisi anggaran dan laporan.', 'Record your first expense or income to start filling in budgets and reports.')}
        actionLabel={t('Catat transaksi', 'Record a transaction')}
        onaction={() => ui.openAdd()}
      />
    {:else}
      <div class="dash-cols">
        <div class="dash-col"><RecentList /></div>
        <div class="dash-col">
          <section class="dash-sec" aria-label={t('Tagihan 7 hari', 'Bills due in 7 days')}>
            <div class="dash-sechead">
              <h2 class="bd-section-title">{t('Jatuh tempo 7 hari', 'Due in 7 days')}</h2>
              <a class="dash-link" href="{base}/tagihan">{t('Lihat semua', 'View all')} <Icon name="chevron-right" size="sm" /></a>
            </div>
            {#if hasDue}
              <DueList days={7} limit={4} />
            {:else}
              <div class="bd-card dash-quiet dash-quiet--card">{t('Tidak ada tagihan dalam 7 hari ke depan.', 'No bills due in the next 7 days.')}</div>
            {/if}
          </section>
          <GoalsPeek />
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .dash {
    gap: var(--space-5);
  }

  /* ------------------------------------------------------------ top row */

  .dash__top {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-4);
  }

  .dash-hero {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-5);
    border-radius: var(--radius-lg);
    background: radial-gradient(110% 90% at 100% 0%, rgba(47, 111, 235, 0.5), transparent 62%),
      linear-gradient(135deg, #111111 0%, #16233d 58%, #22489b 100%);
    color: #ffffff;
    overflow: hidden;
    box-shadow: var(--shadow-md);
  }

  .dash-hero__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .dash-hero__eyebrow {
    font-size: var(--text-caption-size);
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.7);
  }

  .dash-hero :global(.bd-period) {
    color: rgba(255, 255, 255, 0.86);
    margin-left: 0;
    padding-left: 0;
    padding-right: var(--space-1);
    font-size: var(--text-sm-size);
  }

  .dash-hero :global(.bd-period):hover {
    color: #ffffff;
  }

  .dash-hero__num {
    margin-top: var(--space-2);
    font-family: var(--font-display);
    font-size: var(--text-h2-size);
    line-height: var(--text-h2-line);
    font-weight: 700;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .dash-hero__sub {
    margin: 0;
    color: rgba(255, 255, 255, 0.72);
    font-size: var(--text-sm-size);
  }

  .dash-hero__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }

  .dash-hero__cta {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-height: 42px;
    padding: 0 var(--space-4);
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: var(--radius-md);
    background: rgba(255, 255, 255, 0.1);
    color: #ffffff;
    font: inherit;
    font-size: var(--text-sm-size);
    font-weight: 600;
    cursor: pointer;
    transition: background-color var(--motion-fast) var(--ease-out);
  }

  .dash-hero__cta:hover {
    background: rgba(255, 255, 255, 0.18);
  }

  .dash-hero__cta--primary {
    background: var(--color-accent);
    border-color: var(--color-accent);
  }

  .dash-hero__cta--primary:hover {
    background: var(--color-accent-hover);
  }

  /* --------------------------------------------------------- net worth */

  .dash-net {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    overflow: visible;
  }

  .dash-cardhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .dash-cardtitle {
    margin: 0;
    font-family: var(--font-display);
    font-size: var(--text-h5-size);
    font-weight: 600;
    color: var(--color-text);
  }

  .dash-link {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: 32px;
    font-size: var(--text-sm-size);
    font-weight: 500;
    color: var(--color-accent-text);
    text-decoration: none;
    white-space: nowrap;
  }

  .dash-link:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .dash-net__value {
    font-family: var(--font-display);
    font-size: var(--text-h3-size);
    line-height: 1.15;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--color-text);
    overflow-wrap: anywhere;
  }

  .dash-net__trend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-1);
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }

  .dash-net__trend.is-up {
    color: var(--color-success-text);
  }

  .dash-net__trend.is-down {
    color: var(--color-error-text);
  }

  .dash-net__spark {
    margin-left: auto;
  }

  .dash-net__note {
    margin: 0;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
    line-height: var(--text-caption-line);
  }

  .dash-net__rows {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
    padding-top: var(--space-3);
    border-top: 1px solid var(--color-border);
  }

  .dash-net__rows > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dash-net__rows span {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }

  .dash-net__rows strong {
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: var(--color-text);
  }

  .dash-safe {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
    align-items: stretch;
    justify-content: space-between;
    padding: var(--space-4);
    margin-bottom: var(--space-4);
  }
  .dash-safe__main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 180px;
  }
  .dash-safe__main strong {
    font-size: 26px;
    line-height: 1.1;
  }
  .dash-safe__main strong span {
    font-size: 13px;
    font-weight: 500;
    color: var(--color-text-muted);
  }
  .dash-safe__hint,
  .dash-safe__warn {
    margin: 0;
    font-size: 12px;
    color: var(--color-text-muted);
  }
  .dash-safe__side {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-4);
    align-items: center;
  }
  .dash-safe__side > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .dash-safe__side strong {
    font-size: 15px;
  }
  .dash-safe__side strong.is-neg {
    color: var(--color-danger);
  }
  .dash-safe__warn {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--color-warning-text, #8a4b00);
    flex-basis: 100%;
  }
  .dash-health {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-top: var(--space-3);
    border-top: 1px solid var(--color-border);
  }

  .dash-health__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    font-size: var(--text-sm-size);
    color: var(--color-text-muted);
  }

  .dash-health__head strong {
    color: var(--color-text);
    font-weight: 600;
  }

  .dash-health__hint {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }

  /* --------------------------------------------------------------- kpis */

  .dash-kpis {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-3);
  }

  .dash-kpi {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-4);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    color: var(--color-text);
    text-decoration: none;
    transition: border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out);
  }

  .dash-kpi:hover {
    border-color: var(--color-border-strong);
    box-shadow: var(--shadow-sm);
    color: var(--color-text);
  }

  .dash-kpi__top {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .dash-kpi__label {
    font-size: var(--text-sm-size);
    font-weight: 500;
    color: var(--color-text-muted);
  }

  .dash-kpi__value {
    font-family: var(--font-display);
    font-size: var(--text-h4-size);
    line-height: 1.2;
    font-weight: 700;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }

  .dash-kpi__value.is-neg {
    color: var(--color-error-text);
  }

  .dash-kpi__hint {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }

  /* ------------------------------------------------------------- panels */

  .dash-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-4);
  }

  .dash-panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-5);
    overflow: visible;
  }

  .dash-panel__label {
    display: block;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }

  .dash-panel__value {
    display: block;
    margin-top: 2px;
    font-family: var(--font-display);
    font-size: var(--text-h4-size);
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--color-text);
  }

  .dash-panel__value.is-neg {
    color: var(--color-error-text);
  }

  .dash-panel__sub {
    display: block;
    margin-top: 2px;
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: var(--color-text);
  }

  .dash-budget__top {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: var(--space-3);
  }

  .dash-budget__right {
    text-align: right;
  }

  .dash-budget__stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-3);
    padding: var(--space-3) 0;
    border-top: 1px solid var(--color-border);
    border-bottom: 1px solid var(--color-border);
  }

  .dash-budget__stats strong {
    display: block;
    margin-top: 2px;
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: var(--color-text);
  }

  .dash-budget__stats strong.is-neg {
    color: var(--color-error-text);
  }

  .dash-brows {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .dash-brow {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    color: var(--color-text);
    text-decoration: none;
  }

  .dash-brow:hover {
    color: var(--color-text);
  }

  .dash-brow__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .dash-brow__name {
    font-size: var(--text-sm-size);
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dash-brow__amt {
    flex: none;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }

  .dash-wallets__list {
    display: flex;
    flex-direction: column;
    margin: 0 calc(var(--space-5) * -1);
  }

  .dash-wallets__list :global(.bd-item) {
    padding-left: var(--space-5);
    padding-right: var(--space-5);
    background: transparent;
  }

  .dash-quiet {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
    line-height: var(--text-sm-line);
  }

  .dash-quiet--card {
    padding: var(--space-4);
  }

  /* --------------------------------------------------------- lower list */

  .dash-cols {
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-5);
  }

  .dash-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    min-width: 0;
  }

  .dash-sec {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .dash-sechead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
    margin-bottom: var(--space-1);
  }

  .dash-col :global(.bd-section-title) {
    font-size: var(--text-h5-size);
  }

  /* ---------------------------------------------------------- responsive */

  @media (min-width: 600px) {
    .dash-kpis {
      grid-template-columns: repeat(3, 1fr);
    }
    .dash__top {
      grid-template-columns: 1fr;
    }
  }

  @media (min-width: 860px) {
    .dash__top {
      grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
    }
    .dash-hero {
      padding: var(--space-6);
      justify-content: space-between;
    }
    .dash-hero__num {
      font-size: var(--text-h1-size);
      line-height: var(--text-h1-line);
    }
    .dash-grid {
      grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    }
    .dash-cols {
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
      align-items: start;
    }
  }

  @media (max-width: 420px) {
    .dash-hero__num {
      font-size: var(--text-h3-size);
    }
    .dash-budget__stats {
      gap: var(--space-2);
    }
  }
</style>
