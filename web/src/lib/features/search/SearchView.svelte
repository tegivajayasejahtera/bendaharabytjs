<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import Icon from '$lib/ui/Icon.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import TxRow from '$lib/features/transactions/TxRow.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { buildIndex, searchIndexed, groupByMonth, isActive, NO_FILTERS, type Filters, type Period, type TxLike } from './search';
  import { formatMonth, formatMoney } from '$lib/i18n/format';
  import type { Transaction } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  const RECENT_KEY = 'bd.recentSearches';
  let q = $state('');
  let debounced = $state('');
  let filters = $state<Filters>({ ...NO_FILTERS, period: 'all' });
  let showAdv = $state(false);
  let limit = $state(80);
  let recent = $state<string[]>([]);
  let input: HTMLInputElement | undefined = $state();
  let timer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    try {
      recent = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as string[];
    } catch {
      recent = [];
    }
    const pq = page.url.searchParams.get('q');
    if (pq) {
      q = pq;
      debounced = pq;
    }
    input?.focus();
  });

  function oninput() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      debounced = q;
      limit = 80;
    }, 120);
  }
  function remember() {
    const v = q.trim();
    if (!v) return;
    recent = [v, ...recent.filter((x) => x !== v)].slice(0, 8);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    } catch {
      /* ignore */
    }
  }
  function usePast(v: string) {
    q = v;
    debounced = v;
  }
  function clear() {
    q = '';
    debounced = '';
    input?.focus();
  }

  const index = $derived(buildIndex({ txs: ledger.transactions as unknown as TxLike[], accounts: ledger.accounts, categories: ledger.categories, tags: ledger.tags, members: ledger.members }));
  const active = $derived(isActive(debounced, filters));
  const results = $derived(active ? searchIndexed(index, debounced, filters, session.today) : []);
  const groups = $derived(groupByMonth(results.slice(0, limit)));
  const PERIODS = $derived<{ id: Period; label: string }[]>([{ id: 'month', label: t('Bulan ini', 'This month') }, { id: '3m', label: t('3 bulan', '3 months') }, { id: 'year', label: t('Tahun ini', 'This year') }, { id: 'all', label: t('Semua', 'All') }]);
  const KINDS = $derived([{ id: null, label: t('Semua jenis', 'All types') }, { id: 'expense', label: t('Pengeluaran', 'Expenses') }, { id: 'income', label: t('Pemasukan', 'Income') }, { id: 'transfer', label: t('Transfer', 'Transfer') }]);
  const byId = (id: string) => ledger.get('transactions', id) as Transaction;
  function reset() {
    filters = { ...NO_FILTERS };
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <form class="sv__box" role="search" onsubmit={(e) => { e.preventDefault(); remember(); }}>
    <Icon name="search" class="sv__ico" />
    <input bind:this={input} bind:value={q} {oninput} class="bd-input sv__in" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" placeholder={t('Cari catatan, kategori, dompet, tag, atau nominal', 'Search notes, categories, accounts, tags, amounts')} aria-label={t('Cari transaksi', 'Search transactions')} onblur={remember} />
    {#if q}<button type="button" class="sv__clear" aria-label={t('Hapus teks pencarian', 'Clear search')} onclick={clear}><Icon name="close" size="sm" /></button>{/if}
  </form>

  <div class="bd-chips" role="group" aria-label={t('Periode', 'Period')}>
    {#each PERIODS as p (p.id)}<button type="button" class="bd-chip" aria-pressed={filters.period === p.id} onclick={() => (filters.period = p.id)}>{p.label}</button>{/each}
  </div>
  <div class="bd-chips" role="group" aria-label={t('Jenis', 'Type')}>
    {#each KINDS as k (k.label)}<button type="button" class="bd-chip" aria-pressed={filters.kind === k.id} onclick={() => (filters.kind = k.id)}>{k.label}</button>{/each}
    <button type="button" class="bd-chip" aria-pressed={showAdv} onclick={() => (showAdv = !showAdv)}><Icon name="filter" size="sm" />{t('Filter lain', 'More filters')}</button>
  </div>
  {#if showAdv}
    <div class="sv__adv">
      <Select bind:value={filters.accountId} label={t('Dompet', 'Account')} options={[{ value: '', label: t('Semua dompet', 'All accounts') }, ...ledger.accounts.map((a) => ({ value: a.id, label: a.name }))]} />
      <Select bind:value={filters.categoryId} label={t('Kategori', 'Category')} options={[{ value: '', label: t('Semua kategori', 'All categories') }, ...ledger.categories.filter((c) => !c.archived).map((c) => ({ value: c.id, label: (c.parent_id ? '\u2003' : '') + c.name }))]} />
      <Select bind:value={filters.tagId} label={t('Tag', 'Tag')} options={[{ value: '', label: t('Semua tag', 'All tags') }, ...ledger.tags.map((tag) => ({ value: tag.id, label: tag.name }))]} />
    </div>
  {/if}

  {#if !active}
    {#if recent.length}
      <section aria-label={t('Riwayat pencarian', 'Recent searches')}>
        <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Riwayat pencarian', 'Recent searches')}</h2>
        <div class="bd-chips" style="flex-wrap:wrap">
          {#each recent as r (r)}<button type="button" class="bd-chip" onclick={() => usePast(r)}><Icon name="clock" size="sm" />{r}</button>{/each}
        </div>
      </section>
    {/if}
    <p class="bd-caption" style="margin:0">{t('Contoh:', 'Examples:')} <code>kopi</code>, <code>32rb</code>, <code>&gt;100000</code>, <code>#liburan</code></p>
  {:else if results.length === 0}
    <EmptyState icon="search" title={t('Tidak ada transaksi yang cocok', 'No matches')} body={t('Coba kata lain atau hapus satu filter.', 'Try another word or clear a filter.')} actionLabel={t('Reset pencarian dan filter', 'Clear filters')} onaction={() => { reset(); clear(); }} />
  {:else}
    <p class="bd-caption bd-num" aria-live="polite" style="margin:0">{t(results.length + ' transaksi ditemukan', results.length + (results.length === 1 ? ' transaction found' : ' transactions found'))}</p>
    {#each groups as g (g.month)}
      <section aria-label={formatMonth(g.month)}>
        <div class="sv__gh"><h2 class="bd-section-title">{formatMonth(g.month)}</h2><span class="bd-caption bd-num">{g.items.length} · {t('pengeluaran', 'spent')} {formatMoney(g.expense, 'IDR')}</span></div>
        <div class="bd-card" data-testid="search-results">
          {#each g.items as row (row.id)}<TxRow tx={byId(row.id)} swipe={false} />{/each}
        </div>
      </section>
    {/each}
    {#if results.length > limit}<Button onclick={() => (limit += 80)}>{t('Tampilkan lebih banyak', 'Show more')}</Button>{/if}
  {/if}
</div>

<style>
  .sv__box {
    position: relative;
  }
  .sv__box :global(.sv__ico) {
    position: absolute;
    left: var(--space-3);
    top: 50%;
    transform: translateY(-50%);
    color: var(--color-text-subtle);
    pointer-events: none;
  }
  .sv__in {
    width: 100%;
    padding-left: 44px;
    padding-right: 44px;
  }
  .sv__clear {
    position: absolute;
    right: 0;
    top: 0;
    width: var(--bd-touch);
    height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 0;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .sv__in::-webkit-search-cancel-button {
    display: none;
  }
  .sv__adv {
    display: grid;
    gap: var(--space-3);
  }
  .sv__gh {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }
</style>
