<script lang="ts">
  import Line from '$lib/charts/Line.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { wealth } from '$lib/stores/wealth.svelte';
  import { netWorthCombined, balanceBase } from '$lib/stores/selectors';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import { monthShort, formatMoney, formatCompact, formatMonth, monthName } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { prevMonth } from '$domain/date.js';
  import type { Account, AccountKind } from '$lib/api/types';

  const KIND_EN: Record<string, string> = {
    cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable'
  };

  const series = $derived(netWorthCombined(12));
  const now = $derived(series.length ? series[series.length - 1] : { date: session.today, accountsAssets: 0, fixed: 0, investments: 0, assets: 0, liabilities: 0, net: 0, estimated: false, fixedAvailable: false, investmentAvailable: false });
  const before = $derived(series.length > 1 ? series[series.length - 2] : null);
  const change = $derived(before ? now.net - before.net : 0);
  const changeEstimated = $derived(before ? before.estimated : false);
  const estimated = $derived(series.some((p) => p.estimated));
  const prevName = $derived(monthName(prevMonth(session.currentMonth)));

  const fixedTotal = $derived(wealth.fixedFamilyTotal);
  const investTotal = $derived(wealth.investmentMarketTotal);
  const fixedAvailable = $derived(wealth.fixedAvailable);
  const investAvailable = $derived(wealth.investmentAvailable);
  const wealthPending = $derived(!wealth.loaded);
  const fixedPending = $derived(!fixedAvailable && !wealth.loaded);
  const investPending = $derived(!investAvailable && !wealth.loaded);
  const partial = $derived(wealth.loaded && (!fixedAvailable || !investAvailable));
  const wealthEmpty = $derived(ledger.accounts.length === 0 && wealth.loaded && wealth.assets.length === 0 && wealth.investments.length === 0 && fixedTotal === 0 && investTotal === 0);

  const ASSET_KINDS: AccountKind[] = ['cash', 'bank', 'ewallet', 'loan_receivable'];
  const DEBT_KINDS: AccountKind[] = ['credit_card', 'loan_payable'];
  interface Group { kind: AccountKind; total: number; rows: { acc: Account; amount: number }[] }

  function groups(kinds: AccountKind[], sign: 1 | -1): { total: number; groups: Group[] } {
    const gs: Group[] = [];
    let total = 0;
    for (const kind of kinds) {
      const rows = ledger.accounts
        .filter((a) => a.kind === kind)
        .map((acc) => ({ acc, amount: (balanceBase(acc.id) ?? 0) * sign }))
        .filter((r) => r.amount !== 0 || !r.acc.archived)
        .sort((a, b) => b.amount - a.amount);
      if (!rows.length) continue;
      const sum = rows.reduce((s, r) => s + r.amount, 0);
      total += sum;
      gs.push({ kind, total: sum, rows });
    }
    return { total, groups: gs };
  }
  const assets = $derived(groups(ASSET_KINDS, 1));
  const debts = $derived(groups(DEBT_KINDS, -1));
  const liquidTotal = $derived(assets.groups.filter((g) => ['cash', 'bank', 'ewallet'].includes(g.kind)).reduce((s, g) => s + g.total, 0));
  const receivableTotal = $derived(assets.groups.find((g) => g.kind === 'loan_receivable')?.total ?? 0);
  const noRate = $derived(ledger.accounts.filter((a) => balanceBase(a.id) === null).length);
  const labels = $derived(series.map((p) => monthShort(Number(p.date.slice(5, 7)))));
  const titles = $derived(series.map((p) => formatMonth(p.date.slice(0, 7))));
  const aria = $derived(
    t(
      'Kekayaan bersih 12 bulan' + (estimated ? ' (perkiraan aset tetap dan investasi)' : '') + ', sekarang ' + formatMoney(now.net, 'IDR') + (before ? ', ' + (change >= 0 ? 'naik ' : 'turun ') + formatMoney(Math.abs(change), 'IDR') + ' dari bulan lalu' : '') + '.',
      'Net worth over 12 months' + (estimated ? ' (fixed-asset and investment estimate)' : '') + ', now ' + formatMoney(now.net, 'IDR') + (before ? ', ' + (change >= 0 ? 'up ' : 'down ') + formatMoney(Math.abs(change), 'IDR') + ' from last month' : '') + '.'
    )
  );
</script>

{#snippet bdRow(icon: string, label: string, amount: number | null, pending: boolean, neg: boolean)}
  <div class="bd-item nw__bdrow" style="cursor:default;min-height:var(--bd-touch)">
    <span class="nw__bdicon" aria-hidden="true"><Icon name={icon} size="sm" /></span>
    <span class="bd-item__body"><span class="bd-item__title">{label}</span></span>
    {#if pending}
      <Skeleton variant="text" width="72px" />
    {:else if amount === null}
      <span class="bd-item__value nw__muted" aria-label={t('Belum tersedia', 'Not available')}>—</span>
    {:else}
      <span class="bd-item__value bd-num" class:is-neg={neg && amount < 0}>{formatMoney(amount, 'IDR')}</span>
    {/if}
  </div>
{/snippet}

{#if wealthEmpty}
  <EmptyState icon="landmark" title={t('Belum ada dompet', 'No accounts yet')} body={t('Tambahkan dompet atau aset agar Bendahara bisa menghitung kekayaan bersih.', 'Add an account or asset so net worth can be calculated.')} actionLabel={t('Tambah dompet', 'Add account')} href="/akun" />
{:else}
  <div class="bd-page">
    <section class="nw__hero">
      <span class="bd-caption">{t('Kekayaan bersih', 'Net worth')}</span>
      {#if wealthPending && ledger.accounts.length === 0}
        <Skeleton variant="title" width="60%" />
      {:else}
        <CountUp class="bd-hero-num" value={now.net} format={(n) => formatMoney(n, 'IDR')} />
      {/if}
      {#if before}
        <span class="nw__chg bd-num" class:nw__chg--down={change < 0}>
          {change === 0 ? t('Tidak berubah dari ', 'Unchanged from ') + prevName : t(change > 0 ? 'naik ' : 'turun ', change > 0 ? 'up ' : 'down ') + formatCompact(Math.abs(change)) + t(' dari ', ' from ') + prevName}{#if changeEstimated} ({t('perkiraan', 'estimate')}){/if}
        </span>
      {/if}
      <div class="nw__heroStats">
        <div><span class="bd-caption">{t('Aset', 'Assets')}</span><strong class="bd-num">{formatMoney(now.assets, 'IDR')}</strong></div>
        <div><span class="bd-caption">{t('Utang', 'Debts')}</span><strong class="bd-num">{formatMoney(now.liabilities, 'IDR')}</strong></div>
      </div>
      {#if wealthPending}
        <span class="nw__note" role="status">{t('Memuat aset tetap dan investasi…', 'Loading fixed assets & investments…')}</span>
      {:else if partial}
        <Alert tone="warning">{t('Sebagian aset tetap atau investasi belum dimuat. Total kekayaan bersih mungkin belum lengkap.', 'Some fixed assets or investments could not load, so the net worth total may be incomplete.')}</Alert>
      {:else if estimated}
        <span class="nw__note">{t('Angka untuk bulan sebelumnya adalah perkiraan. Aset tetap memakai nilai setelah penyusutan pada akhir bulan. Investasi memakai nilai pasar saat ini.', 'Earlier months are estimates: fixed assets use month-end depreciation and investments use current market value.')}</span>
      {/if}
    </section>

    <section class="bd-card bd-card--pad" aria-label={t('Grafik kekayaan bersih', 'Net worth chart')}>
      <Line
        height={180} format={formatCompact} xLabels={labels} xTitles={titles} labelEvery={2} ariaLabel={aria}
        yMin="auto"
        series={[{ id: 'nw', name: t('Kekayaan bersih', 'Net worth'), values: series.map((p) => p.net), colour: 'var(--color-accent)', area: true }]}
      />
      {#if estimated}
        <p class="nw__footnote">{t('Grafik memakai perkiraan untuk bulan sebelumnya. Aset tetap memakai nilai setelah penyusutan pada akhir bulan. Investasi memakai nilai pasar saat ini.', 'The chart estimates earlier months: fixed assets are depreciated at each month-end and investments use current market value.')}</p>
      {/if}
    </section>

    <section aria-label={t('Rincian kekayaan', 'Wealth breakdown')}>
      <div class="nw__head"><h2 class="bd-section-title">{t('Rincian kekayaan', 'Wealth breakdown')}</h2><strong class="bd-num">{formatMoney(now.assets, 'IDR')}</strong></div>
      <div class="bd-card">
        {@render bdRow('wallet', t('Kas & dompet', 'Cash & wallets'), liquidTotal, false, false)}
        {@render bdRow('home', t('Aset tetap', 'Fixed assets'), fixedAvailable ? fixedTotal : null, fixedPending, false)}
        {@render bdRow('trending-up', t('Investasi', 'Investments'), investAvailable ? investTotal : null, investPending, false)}
        {@render bdRow('hand-coins', t('Piutang', 'Receivables'), receivableTotal, false, false)}
        {@render bdRow('credit-card', t('Utang', 'Debts'), debts.total, false, true)}
      </div>
    </section>

    {#snippet block(title: string, total: number, gs: Group[])}
      <section aria-label={title}>
        <div class="nw__head"><h2 class="bd-section-title">{title}</h2><strong class="bd-num">{formatMoney(total, 'IDR')}</strong></div>
        <div class="bd-card">
          {#each gs as g (g.kind)}
            <div class="bd-group-head"><span>{t(ACCOUNT_KIND_LABEL[g.kind], KIND_EN[g.kind] ?? ACCOUNT_KIND_LABEL[g.kind])}</span><span class="bd-num">{formatMoney(g.total, 'IDR')}</span></div>
            {#each g.rows as r (r.acc.id)}
              <div class="bd-item" style="cursor:default;min-height:var(--bd-touch)">
                <span class="bd-item__body"><span class="bd-item__title">{r.acc.name}{r.acc.archived ? t(' (arsip)', ' (archived)') : ''}</span></span>
                <span class="bd-item__value bd-num">{formatMoney(r.amount, 'IDR')}</span>
              </div>
            {/each}
          {/each}
        </div>
      </section>
    {/snippet}
    {#if assets.groups.length}{@render block(t('Rincian dompet', 'Accounts & wallets'), assets.total, assets.groups)}{/if}
    {#if debts.groups.length}{@render block(t('Rincian utang', 'Debt details'), debts.total, debts.groups)}{/if}

    {#if noRate > 0}
      <Alert tone="warning">{t('Bendahara tidak menghitung ' + noRate + ' dompet karena kursnya belum tersedia. Perbarui kurs di Pengaturan.', noRate + (noRate === 1 ? ' account has' : ' accounts have') + ' no exchange rate and ' + (noRate === 1 ? 'is' : 'are') + ' not counted. Update rates in Settings.')}</Alert>
    {/if}
    <p class="bd-caption" style="margin:0">{t('Kekayaan bersih adalah kas, dompet, piutang, aset tetap, dan investasi dikurangi utang. Perhitungan mencakup dompet yang diarsipkan. Untuk mata uang asing, Bendahara memakai kurs terakhir.', 'Net worth = cash, wallets, receivables, fixed assets, and investments minus debts, including archived accounts. Foreign currencies use the latest rate.')}</p>
  </div>
{/if}

<style>
  .nw__hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .nw__chg {
    font-size: var(--text-sm-size);
    color: var(--color-success-text);
  }
  .nw__chg--down {
    color: var(--color-error-text);
  }
  .nw__heroStats {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-3);
    margin-top: var(--space-2);
    max-width: 480px;
  }
  .nw__heroStats > div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .nw__heroStats strong {
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: var(--color-text);
  }
  .nw__note {
    margin-top: var(--space-1);
    font-size: var(--text-caption-size);
    line-height: var(--text-caption-line);
    color: var(--color-text-muted);
  }
  .nw__footnote {
    margin: var(--space-2) 0 0;
    font-size: var(--text-caption-size);
    line-height: var(--text-caption-line);
    color: var(--color-text-muted);
  }
  .nw__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }
  .nw__bdicon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    color: var(--color-text-muted);
  }
  .nw__muted {
    color: var(--color-text-muted);
  }
  .nw__bdrow :global(.is-neg) {
    color: var(--color-error-text);
  }
</style>
