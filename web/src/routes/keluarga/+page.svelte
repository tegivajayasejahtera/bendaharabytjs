<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatDate, formatMonth } from '$lib/i18n/format';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { wealth } from '$lib/stores/wealth.svelte';
  import { balanceBase, netWorthCombined, monthTotals, currentPeriod } from '$lib/stores/selectors';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import { baseCur, money } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let presenting = $state(false);

  $effect(() => {
    if (typeof document === 'undefined') return;
    if (!presenting) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  });

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      }
    };
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && presenting) presenting = false;
  }

  const cur = $derived(baseCur());
  const familyName = $derived(session.me?.ledger.name || t('Keluarga', 'Family'));
  const period = $derived(currentPeriod());
  const series = $derived(netWorthCombined(6));
  const nwNow = $derived(series.length ? series[series.length - 1] : { date: session.today, assets: 0, liabilities: 0, net: 0 });
  const nwPrev = $derived(series.length > 1 ? series[series.length - 2] : null);

  const fixedTotal = $derived(wealth.fixedFamilyTotal);
  const investTotal = $derived(wealth.investmentMarketTotal);
  const fixedAvailable = $derived(wealth.fixedAvailable);
  const investAvailable = $derived(wealth.investmentAvailable);
  const fixedPending = $derived(!fixedAvailable && !wealth.loaded);
  const investPending = $derived(!investAvailable && !wealth.loaded);
  const wealthPending = $derived(!wealth.loaded);
  const extrasPartial = $derived(wealth.loaded && (!fixedAvailable || !investAvailable));

  // Shared combined series: same numbers as Beranda and /kekayaan, no double adding here.
  const totalNet = $derived(nwNow.net);
  const totalAssets = $derived(nwNow.assets);
  const debt = $derived(Math.max(0, nwNow.liabilities));
  const delta = $derived(nwPrev ? nwNow.net - nwPrev.net : 0);

  const balances = $derived.by(() => {
    let liquid = 0;
    let receivable = 0;
    for (const a of ledger.accounts) {
      if (a.deleted_at) continue;
      const bb = balanceBase(a.id);
      if (bb === null) continue;
      if (a.kind === 'cash' || a.kind === 'bank' || a.kind === 'ewallet') liquid += bb;
      else if (a.kind === 'loan_receivable') receivable += bb;
    }
    return { liquid, receivable };
  });

  const periodTxs = $derived(ledger.transactions.filter((t) => t.date >= period.start && t.date <= period.end));
  const periodIncome = $derived(periodTxs.reduce((n, t) => n + (t.kind === 'income' ? t.base_amount : 0), 0));
  const periodExpense = $derived(periodTxs.reduce((n, t) => n + (t.kind === 'expense' ? t.base_amount : 0), 0));
  const periodNet = $derived(periodIncome - periodExpense);

  interface MemberStat {
    id: string;
    name: string;
    income: number;
    expense: number;
  }

  const memberStats = $derived.by(() => {
    const map = new Map<string, MemberStat>();
    for (const m of ledger.members) map.set(m.id, { id: m.id, name: m.display_name, income: 0, expense: 0 });
    for (const tx of periodTxs) {
      if (tx.kind !== 'income' && tx.kind !== 'expense') continue;
      const id = tx.member_id || 'unknown';
      let row = map.get(id);
      if (!row) {
        row = { id, name: ledger.member(id)?.display_name || t('Anggota', 'Member'), income: 0, expense: 0 };
        map.set(id, row);
      }
      if (tx.kind === 'income') row.income += tx.base_amount;
      else row.expense += tx.base_amount;
    }
    return [...map.values()].sort((a, b) => (b.income + b.expense) - (a.income + a.expense) || a.name.localeCompare(b.name));
  });

  const maxMemberFlow = $derived(Math.max(1, ...memberStats.flatMap((m) => [m.income, m.expense])));

  const recentMonths = $derived.by(() => {
    const out: { month: string; label: string; income: number; expense: number; net: number }[] = [];
    const t = session.today;
    let y = Number(t.slice(0, 4));
    let m = Number(t.slice(5, 7));
    for (let i = 0; i < 6; i++) {
      const key = y + '-' + String(m).padStart(2, '0');
      const tot = monthTotals(key);
      out.push({ month: key, label: formatMonth(key, { short: true }), income: tot.income, expense: tot.expense, net: tot.net });
      m -= 1;
      if (m === 0) {
        m = 12;
        y -= 1;
      }
    }
    return out;
  });

  function pctOf(value: number, max: number): number {
    if (max <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
  }

  function memberInitial(name: string): string {
    return (name.trim().charAt(0) || '?').toUpperCase();
  }
</script>

<svelte:head><title>{pageTitle(t('Keluarga', 'Family'))}</title></svelte:head>

<svelte:window onkeydown={onKey} />

<div class="bd-page v3-page">
  <section class="v3-hero" aria-label={t('Kekayaan bersih keluarga', 'Family net worth')}>
    <span class="v3-hero__eyebrow">{t('Kekayaan bersih', 'Net worth')} · {familyName}</span>
    <span class="v3-hero__num">{money(totalNet, cur)}</span>
    <p class="v3-hero__sub">
      {#if nwPrev}
        {delta > 0 ? t('Naik ' + money(delta, cur), 'Up ' + money(delta, cur)) : delta < 0 ? t('Turun ' + money(-delta, cur), 'Down ' + money(-delta, cur)) : t('Sama seperti', 'Same as')} {t(delta === 0 ? 'bulan lalu' : 'dibanding bulan lalu', 'compared with last month')}
      {:else}
        {t('Posisi per', 'Position as of')} {formatDate(session.today, { short: true })}
      {/if}
      {#if extrasPartial} · {t('sebagian aset belum tersedia', 'some assets are not yet available')}{:else if wealthPending} · {t('memuat aset…', 'loading assets…')}{/if}
    </p>
    <div class="v3-hero__chips">
      <span class="v3-hero__chip"><Icon name="landmark" size="sm" /> {t('Aset', 'Assets')} {money(totalAssets, cur)}</span>
      <span class="v3-hero__chip"><Icon name="credit-card" size="sm" /> {t('Utang', 'Debt')} {money(debt, cur)}</span>
      <span class="v3-hero__chip"><Icon name="calendar" size="sm" /> {formatDate(period.start, { short: true })} – {formatDate(period.end, { short: true })}</span>
    </div>
    <div class="v3-hero__actions">
      <button type="button" class="v3-hero__btn v3-hero__btn--primary" onclick={() => (presenting = true)}>
        <Icon name="play" size="sm" /> {t('Mode presentasi', 'Presentation mode')}
      </button>
    </div>
  </section>

  <section aria-label={t('Rincian kekayaan', 'Wealth breakdown')}>
    <div class="v3-grid--kpi">
      <div class="v3-card">
        <span class="v3-kpi__label"><Icon name="wallet" size="sm" /> {t('Kas & dompet', 'Cash & wallets')}</span>
        <span class="v3-kpi__value">{money(balances.liquid, cur)}</span>
        <span class="v3-note">{t('Tunai, rekening bank, dan dompet digital', 'Cash, bank, e-wallet')}</span>
      </div>
      {#if balances.receivable > 0}
        <div class="v3-card">
          <span class="v3-kpi__label"><Icon name="hand-coins" size="sm" /> {t('Piutang', 'Receivables')}</span>
          <span class="v3-kpi__value">{money(balances.receivable, cur)}</span>
          <span class="v3-note">{t('Uang yang dipinjamkan kepada orang lain', 'Money lent to others')}</span>
        </div>
      {/if}
      <div class="v3-card">
        <span class="v3-kpi__label"><Icon name="home" size="sm" /> {t('Aset tetap', 'Fixed assets')}</span>
        {#if fixedPending}
          <Skeleton variant="title" width="70%" />
        {:else}
          <span class="v3-kpi__value">{fixedAvailable ? money(fixedTotal, cur) : '—'}</span>
        {/if}
        <span class="v3-note">{fixedPending ? t('Memuat…', 'Loading…') : fixedAvailable ? t('Properti, kendaraan, barang', 'Property, vehicles, goods') : t('Belum tersedia', 'Not yet available')}</span>
      </div>
      <div class="v3-card">
        <span class="v3-kpi__label"><Icon name="trending-up" size="sm" /> {t('Investasi', 'Investments')}</span>
        {#if investPending}
          <Skeleton variant="title" width="70%" />
        {:else}
          <span class="v3-kpi__value">{investAvailable ? money(investTotal, cur) : '—'}</span>
        {/if}
        <span class="v3-note">{investPending ? t('Memuat…', 'Loading…') : investAvailable ? t('Saham, reksa dana, emas', 'Stocks, mutual funds, gold') : t('Belum tersedia', 'Not yet available')}</span>
      </div>
      <div class="v3-card">
        <span class="v3-kpi__label"><Icon name="credit-card" size="sm" /> {t('Utang', 'Debt')}</span>
        <span class="v3-kpi__value {debt > 0 ? 'v3-kpi__value--neg' : ''}">{money(debt, cur)}</span>
        <span class="v3-note">{t('Kartu kredit & pinjaman', 'Credit cards & loans')}</span>
      </div>
    </div>
  </section>

  <section aria-label={t('Arus kas periode berjalan', 'Current period cash flow')}>
    <div class="v3-sechead" style="margin-bottom:var(--space-3)">
      <div>
        <h2 class="v3-sectitle">{t('Arus kas periode berjalan', 'Current period cash flow')}</h2>
        <span class="v3-note">{formatDate(period.start, { short: true })} – {formatDate(period.end, { short: true })} · {t('sisa', 'remaining')} {period.remainingDays} {t('hari', 'days')}</span>
      </div>
      <div class="v3-row">
        <Badge tone="success">{t('Masuk', 'In')} {money(periodIncome, cur)}</Badge>
        <Badge tone="error">{t('Keluar', 'Out')} {money(periodExpense, cur)}</Badge>
        <Badge tone={periodNet >= 0 ? 'accent' : 'warning'}>{t('Selisih', 'Net')} {money(periodNet, cur)}</Badge>
      </div>
    </div>
    <div class="v3-grid--2">
      {#each memberStats as m (m.id)}
        <article class="v3-card">
          <div class="v3-row" style="flex-wrap:nowrap">
            <span class="v3-avatar" aria-hidden="true">{memberInitial(m.name)}</span>
            <div class="v3-li__body">
              <span class="v3-li__title">{m.name}{m.id === session.memberId ? t(' (kamu)', ' (you)') : ''}</span>
              <span class="v3-note">{t('Selisih', 'Net')} {money(m.income - m.expense, cur)}</span>
            </div>
          </div>
          <div class="v3-bars">
            <div class="v3-bar">
              <div class="v3-bar__head">
                <span class="v3-bar__name">{t('Pemasukan', 'Income')}</span>
                <span class="v3-bar__val v3-amount--in">{money(m.income, cur)}</span>
              </div>
              <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--in" style="width:{pctOf(m.income, maxMemberFlow)}%"></div></div>
            </div>
            <div class="v3-bar">
              <div class="v3-bar__head">
                <span class="v3-bar__name">{t('Pengeluaran', 'Expenses')}</span>
                <span class="v3-bar__val v3-amount--out">{money(m.expense, cur)}</span>
              </div>
              <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--out" style="width:{pctOf(m.expense, maxMemberFlow)}%"></div></div>
            </div>
          </div>
        </article>
      {/each}
    </div>
    {#if memberStats.length === 0}
      <div class="v3-quiet">{t('Belum ada anggota di ruang ini.', 'No members in this space yet.')}</div>
    {/if}
  </section>

  <section aria-label={t('Ringkasan bulanan', 'Monthly summary')}>
    <div class="v3-sechead" style="margin-bottom:var(--space-3)">
      <h2 class="v3-sectitle">{t('Enam bulan terakhir', 'Last six months')}</h2>
      <span class="v3-note">{t('Pemasukan, pengeluaran, dan selisih tiap bulan', 'Income, expenses, and net for each month')}</span>
    </div>
    <div class="v3-grid--kpi">
      {#each recentMonths as rm (rm.month)}
        <div class="v3-card {rm.month === session.currentMonth ? 'v3-card--accent' : ''}">
          <div class="v3-sechead">
            <span class="v3-kpi__label">{rm.label}</span>
            {#if rm.month === session.currentMonth}<Badge tone="accent">{t('Bulan ini', 'This month')}</Badge>{/if}
          </div>
          <span class="v3-kpi__value {rm.net >= 0 ? 'v3-kpi__value--pos' : 'v3-kpi__value--neg'}">{money(rm.net, cur)}</span>
          <div class="v3-kv"><span>{t('Masuk', 'In')}</span><span class="v3-amount--in">{money(rm.income, cur)}</span></div>
          <div class="v3-kv"><span>{t('Keluar', 'Out')}</span><span class="v3-amount--out">{money(rm.expense, cur)}</span></div>
        </div>
      {/each}
    </div>
  </section>

  <p class="v3-note">
    {t('Kekayaan bersih = kas & dompet + piutang + aset tetap + investasi − utang. Angka ini berasal dari catatan yang sudah disinkronkan di perangkat ini.', 'Net worth = cash & wallets + receivables + fixed assets + investments − debt. Figures follow the records synced on this device.')}
  </p>
</div>

{#if presenting}
  <div class="v3-present" role="dialog" aria-modal="true" aria-label={t('Mode presentasi keluarga', 'Family presentation mode')} use:portal>
    <div class="v3-present__top">
      <span class="v3-present__label">{t('Kekayaan bersih', 'Net worth')} · {familyName}</span>
      <button type="button" class="v3-present__close" onclick={() => (presenting = false)}>
        <Icon name="close" size="sm" /> {t('Tutup', 'Close')}
      </button>
    </div>
    <div class="v3-present__hero">
      <span class="v3-present__num">{money(totalNet, cur)}</span>
      <span class="v3-present__sub">
        {formatDate(session.today, { weekday: true })}
        {#if nwPrev} · {delta >= 0 ? '+' : ''}{money(delta, cur)} {t('dari bulan lalu', 'from last month')}{/if}
      </span>
    </div>
    <div class="v3-present__grid">
      <div class="v3-present__tile"><span>{t('Total aset', 'Total assets')}</span><strong>{money(totalAssets, cur)}</strong></div>
      <div class="v3-present__tile"><span>{t('Utang', 'Debt')}</span><strong>{money(debt, cur)}</strong></div>
      <div class="v3-present__tile v3-present__tile--in"><span>{t('Pemasukan periode ini', 'Income this period')}</span><strong>{money(periodIncome, cur)}</strong></div>
      <div class="v3-present__tile v3-present__tile--out"><span>{t('Pengeluaran periode ini', 'Expenses this period')}</span><strong>{money(periodExpense, cur)}</strong></div>
    </div>
    <div class="v3-present__grid">
      <div class="v3-present__tile"><span>{t('Kas & dompet', 'Cash & wallets')}</span><strong>{money(balances.liquid, cur)}</strong></div>
      <div class="v3-present__tile"><span>{t('Aset tetap', 'Fixed assets')}</span><strong>{fixedAvailable ? money(fixedTotal, cur) : '—'}</strong></div>
      <div class="v3-present__tile"><span>{t('Investasi', 'Investments')}</span><strong>{investAvailable ? money(investTotal, cur) : '—'}</strong></div>
      <div class="v3-present__tile"><span>{t('Selisih periode', 'Period net')}</span><strong>{money(periodNet, cur)}</strong></div>
    </div>
    <p class="v3-present__foot">{t('Untuk kembali, tekan Esc atau pilih Tutup. Data berasal dari catatan terbaru di perangkat ini.', 'Press Esc or the Close button to go back. Data follows the latest records on this device.')}</p>
  </div>
{/if}
