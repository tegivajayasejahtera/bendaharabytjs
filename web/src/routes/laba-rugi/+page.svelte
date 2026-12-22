<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatDate } from '$lib/i18n/format';
  import { session } from '$lib/stores/session.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Input from '$lib/ui/Input.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { getPnl, type PnlResponse, type PnlCategory } from '$lib/features/v3-modes/api';
  import { baseCur, money, errorText, addDaysStr, lastDayStr } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  type Preset = 'month' | 'last' | '30d' | 'custom';

  let preset = $state<Preset>('month');
  let applied = $state<{ from: string; to: string }>({ from: '', to: '' });
  let customFrom = $state('');
  let customTo = $state('');
  let data = $state<PnlResponse | null>(null);
  let loading = $state(true);
  let error = $state('');
  let reqSeq = 0;

  const cur = $derived(baseCur());
  const today = $derived(session.today);

  function currentMonthRange(): { from: string; to: string } {
    const t = session.today;
    const [y, m] = t.slice(0, 7).split('-').map(Number);
    return { from: t.slice(0, 8) + '01', to: t.slice(0, 8) + lastDayStr(y, m) };
  }

  function lastMonthRange(): { from: string; to: string } {
    const t = session.today;
    const [y, m] = t.slice(0, 7).split('-').map(Number);
    const py = m === 1 ? y - 1 : y;
    const pm = m === 1 ? 12 : m - 1;
    const mm = String(pm).padStart(2, '0');
    return { from: py + '-' + mm + '-01', to: py + '-' + mm + '-' + lastDayStr(py, pm) };
  }

  function rangeFor(p: Preset): { from: string; to: string } {
    if (p === 'month') return currentMonthRange();
    if (p === 'last') return lastMonthRange();
    if (p === '30d') return { from: addDaysStr(session.today, -29), to: session.today };
    return { from: customFrom, to: customTo };
  }

  async function fetchPnl(range: { from: string; to: string }) {
    if (!range.from || !range.to) {
      error = t('Lengkapi tanggal mulai dan tanggal akhir.', 'Fill in both the start and end dates.');
      return;
    }
    if (range.from > range.to) {
      error = t('Tanggal mulai tidak boleh setelah tanggal akhir.', 'The start date cannot be after the end date.');
      return;
    }
    const seq = ++reqSeq;
    loading = true;
    error = '';
    try {
      const res = await getPnl(range.from, range.to);
      if (seq !== reqSeq) return;
      data = res;
      applied = { from: res.from, to: res.to };
    } catch (e) {
      if (seq !== reqSeq) return;
      error = errorText(e, t('Laporan laba-rugi tidak dapat dimuat.', 'Profit & loss report could not be loaded.'));
      data = null;
    } finally {
      if (seq === reqSeq) loading = false;
    }
  }

  onMount(() => {
    const r = currentMonthRange();
    customFrom = r.from;
    customTo = r.to;
    applied = r;
    void fetchPnl(r);
  });

  function pickPreset(p: Preset) {
    preset = p;
    if (p === 'custom') {
      if (!customFrom) customFrom = applied.from;
      if (!customTo) customTo = applied.to;
      return;
    }
    const range = rangeFor(p);
    applied = range;
    void fetchPnl(range);
  }

  function applyCustom() {
    preset = 'custom';
    const range = { from: customFrom, to: customTo };
    if (range.from > range.to) {
      error = t('Tanggal mulai tidak boleh setelah tanggal akhir.', 'The start date cannot be after the end date.');
      return;
    }
    void fetchPnl(range);
  }

  const incomeCats = $derived((data?.categories ?? []).filter((c) => c.kind === 'income'));
  const expenseCats = $derived((data?.categories ?? []).filter((c) => c.kind === 'expense'));
  const incomeTotal = $derived(incomeCats.reduce((n, c) => n + Number(c.amount || 0), 0));
  const expenseTotal = $derived(expenseCats.reduce((n, c) => n + Number(c.amount || 0), 0));
  const maxFlow = $derived(Math.max(data?.income ?? 0, data?.expense ?? 0, 1));
  const net = $derived(data?.net ?? 0);
  const periodLabel = $derived(applied.from && applied.to ? formatDate(applied.from, { short: true }) + ' – ' + formatDate(applied.to, { short: true }) : '');

  const GROUP_LABEL: Record<string, string> = { need: 'Kebutuhan', want: 'Keinginan', saving: 'Tabungan' };
  const GROUP_LABEL_EN: Record<string, string> = { Kebutuhan: 'Needs', Keinginan: 'Wants', Tabungan: 'Savings' };

  function groupLabel(key: string): string {
    const id = GROUP_LABEL[key] ?? key;
    return t(id, GROUP_LABEL_EN[id] ?? id);
  }

  function share(amount: number, total: number): number {
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((amount / total) * 100)));
  }

  function catLabel(c: PnlCategory): string {
    return c.name || t('Tanpa Kategori', 'Uncategorized');
  }
</script>

<svelte:head><title>{pageTitle(t('Laba-Rugi', 'Profit & Loss'))}</title></svelte:head>

<div class="bd-page v3-page">
  <section class="v3-card" aria-label={t('Pilih periode laporan', 'Choose report period')}>
    <div class="v3-spread">
      <div class="v3-seg" role="group" aria-label={t('Pilihan periode laporan', 'Period presets')}>
        <button type="button" class="v3-seg__btn" aria-pressed={preset === 'month'} onclick={() => pickPreset('month')}>{t('Bulan ini', 'This month')}</button>
        <button type="button" class="v3-seg__btn" aria-pressed={preset === 'last'} onclick={() => pickPreset('last')}>{t('Bulan lalu', 'Last month')}</button>
        <button type="button" class="v3-seg__btn" aria-pressed={preset === '30d'} onclick={() => pickPreset('30d')}>{t('30 hari', '30 days')}</button>
        <button type="button" class="v3-seg__btn" aria-pressed={preset === 'custom'} onclick={() => pickPreset('custom')}>{t('Kustom', 'Custom')}</button>
      </div>
      {#if periodLabel}<Badge tone="neutral"><Icon name="calendar" size="sm" /> {periodLabel}</Badge>{/if}
    </div>

    {#if preset === 'custom'}
      <div class="v3-inline-edit">
        <Input label={t('Tanggal mulai', 'From date')} type="date" bind:value={customFrom} max={customTo || undefined} />
        <Input label={t('Tanggal akhir', 'To date')} type="date" bind:value={customTo} min={customFrom || undefined} />
        <Button variant="primary" icon="filter" loading={loading} onclick={applyCustom}>{t('Terapkan', 'Apply')}</Button>
      </div>
    {/if}
  </section>

  <ModeState loading={loading} error={error} onretry={() => fetchPnl(applied.from ? applied : rangeFor(preset === 'custom' ? 'month' : preset))} label={t('Memuat laporan laba-rugi…', 'Loading profit & loss report…')} />

  {#if !loading && !error && data}
    {#if data.tx_count === 0 && data.income === 0 && data.expense === 0}
      <EmptyState
        icon="chart-bar"
        title={t('Belum ada transaksi', 'No transactions yet')}
        body={t('Tidak ada pemasukan atau pengeluaran yang disetujui untuk periode ', 'No approved income or expenses in the range ') + periodLabel + '.'}
      />
    {:else}
      <div class="v3-grid--kpi">
        <div class="v3-card">
          <span class="v3-kpi__label"><Icon name="trending-up" size="sm" /> {t('Pemasukan', 'Income')}</span>
          <span class="v3-kpi__value v3-kpi__value--pos">{money(data.income, cur)}</span>
          <span class="v3-note">{t(incomeCats.length + ' kategori', incomeCats.length + ' categories')}</span>
        </div>
        <div class="v3-card">
          <span class="v3-kpi__label"><Icon name="trending-down" size="sm" /> {t('Pengeluaran', 'Expenses')}</span>
          <span class="v3-kpi__value v3-kpi__value--neg">{money(data.expense, cur)}</span>
          <span class="v3-note">{t(expenseCats.length + ' kategori', expenseCats.length + ' categories')}</span>
        </div>
        <div class="v3-card {net >= 0 ? 'v3-card--accent' : ''}">
          <span class="v3-kpi__label"><Icon name="percent" size="sm" /> {net >= 0 ? t('Laba bersih', 'Net profit') : t('Rugi bersih', 'Net loss')}</span>
          <span class="v3-kpi__value {net >= 0 ? 'v3-kpi__value--pos' : 'v3-kpi__value--neg'}">{money(net, cur)}</span>
          <span class="v3-note">{t(data.tx_count + ' transaksi disetujui', data.tx_count + ' approved transactions')}</span>
        </div>
      </div>

      <section class="v3-card" aria-label={t('Perbandingan arus kas', 'Cash flow comparison')}>
        <div class="v3-sechead">
          <h2 class="v3-sectitle">{t('Arus kas periode ini', 'Cash flow for this period')}</h2>
          <Badge tone="neutral">{periodLabel}</Badge>
        </div>
        <div class="v3-bars">
          <div class="v3-bar">
            <div class="v3-bar__head">
              <span class="v3-bar__name">{t('Pemasukan', 'Income')}</span>
              <span class="v3-bar__val">{money(data.income, cur)}</span>
            </div>
            <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--in" style="width:{share(data.income, maxFlow)}%"></div></div>
          </div>
          <div class="v3-bar">
            <div class="v3-bar__head">
              <span class="v3-bar__name">{t('Pengeluaran', 'Expenses')}</span>
              <span class="v3-bar__val">{money(data.expense, cur)}</span>
            </div>
            <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--out" style="width:{share(data.expense, maxFlow)}%"></div></div>
          </div>
        </div>
        <p class="v3-note">{t('Laporan hanya menghitung transaksi yang disetujui. Transaksi yang menunggu persetujuan atau ditolak tidak dihitung.', 'Only approved transactions are counted. Transactions waiting for approval or rejected are excluded.')}</p>
      </section>

      <div class="v3-grid--2">
        <section class="v3-card" aria-label={t('Pemasukan per kategori', 'Income by category')}>
          <div class="v3-sechead">
            <h2 class="v3-sectitle">{t('Pemasukan per kategori', 'Income by category')}</h2>
            <Badge tone="success">{money(data.income, cur)}</Badge>
          </div>
          {#if incomeCats.length === 0}
            <p class="v3-quiet">{t('Belum ada pemasukan pada periode ini.', 'No income in this period yet.')}</p>
          {:else}
            <div class="v3-bars">
              {#each incomeCats as c (c.category_id ?? c.name)}
                <div class="v3-bar">
                  <div class="v3-bar__head">
                    <span class="v3-bar__name">{catLabel(c)}</span>
                    <span class="v3-bar__val">{money(c.amount, cur)} · {share(c.amount, incomeTotal)}%</span>
                  </div>
                  <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--in" style="width:{share(c.amount, incomeTotal)}%"></div></div>
                </div>
              {/each}
            </div>
          {/if}
        </section>

        <section class="v3-card" aria-label={t('Pengeluaran per kategori', 'Expenses by category')}>
          <div class="v3-sechead">
            <h2 class="v3-sectitle">{t('Pengeluaran per kategori', 'Expenses by category')}</h2>
            <Badge tone="error">{money(data.expense, cur)}</Badge>
          </div>
          {#if expenseCats.length === 0}
            <p class="v3-quiet">{t('Belum ada pengeluaran pada periode ini.', 'No expenses in this period yet.')}</p>
          {:else}
            <div class="v3-bars">
              {#each expenseCats as c (c.category_id ?? c.name)}
                <div class="v3-bar">
                  <div class="v3-bar__head">
                    <span class="v3-bar__name">
                      {catLabel(c)}
                      {#if c.budget_group && GROUP_LABEL[c.budget_group]}
                        <span class="v3-note"> · {groupLabel(c.budget_group)}</span>
                      {/if}
                    </span>
                    <span class="v3-bar__val">{money(c.amount, cur)} · {share(c.amount, expenseTotal)}%</span>
                  </div>
                  <div class="v3-bar__track"><div class="v3-bar__fill v3-bar__fill--out" style="width:{share(c.amount, expenseTotal)}%"></div></div>
                </div>
              {/each}
            </div>
          {/if}
        </section>
      </div>
    {/if}
  {/if}
</div>
