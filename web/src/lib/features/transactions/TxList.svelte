<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import PickSheet, { type PickItem } from '$lib/features/add/PickSheet.svelte';
  import TxRow from './TxRow.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { monthTotals } from '$lib/stores/selectors';
  import { formatDate, formatMoney, monthName } from '$lib/i18n/format';
  import { flyIn, stagger } from '$lib/motion/transitions';
  import type { Transaction } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    month, dayFilter = null, compactHeader = false, initialKind = 'all'
  }: {
    month: string; dayFilter?: string | null; compactHeader?: boolean;
    /** Deep-link filter from Beranda ("Pemasukan"/"Pengeluaran" cards). */
    initialKind?: KindFilter;
  } = $props();

  type KindFilter = 'all' | 'expense' | 'income' | 'transfer';
  let kindF = $state<KindFilter>(untrack(() => initialKind));
  let accountF = $state('');
  let categoryF = $state('');
  let memberF = $state('');
  let tagF = $state('');
  let pick = $state<'' | 'account' | 'category' | 'member' | 'tag'>('');
  let pickOpen = $state(false);
  let limit = $state(60);
  let sentinel: HTMLElement | undefined = $state();

  const totals = $derived(monthTotals(month));
  const monthTx = $derived(ledger.txByMonth(month));
  const anyFilter = $derived(kindF !== 'all' || !!accountF || !!categoryF || !!memberF || !!tagF);

  const filtered = $derived.by(() => {
    const topOf = (id: string | null) => (id ? (ledger.category(id)?.parent_id ?? id) : '');
    return monthTx.filter((tx) => {
      if (dayFilter && tx.date !== dayFilter) return false;
      if (kindF !== 'all' && tx.kind !== kindF) return false;
      if (accountF && tx.account_id !== accountF && tx.to_account_id !== accountF) return false;
      if (categoryF && tx.category_id !== categoryF && topOf(tx.category_id) !== categoryF) return false;
      if (memberF && tx.member_id !== memberF) return false;
      if (tagF && !tx.tag_ids.includes(tagF)) return false;
      return true;
    });
  });

  const groups = $derived.by(() => {
    const out: { date: string; rows: Transaction[]; net: number }[] = [];
    let shown = 0;
    for (const tx of filtered) {
      if (shown >= limit) break;
      let g = out[out.length - 1];
      if (!g || g.date !== tx.date) out.push((g = { date: tx.date, rows: [], net: 0 }));
      g.rows.push(tx);
      shown++;
    }
    // day net over all rows of that day (not just the window)
    for (const g of out) {
      let net = 0;
      for (const tx of filtered) if (tx.date === g.date) net += tx.kind === 'income' ? tx.base_amount : tx.kind === 'expense' ? -tx.base_amount : 0;
      g.net = net;
    }
    return out;
  });
  const hasMore = $derived(filtered.length > limit);

  $effect(() => {
    void month;
    void dayFilter;
    limit = 60;
  });
  // Deep link (?jenis=income|expense|transfer) wins whenever it changes, e.g. tapping the
  // Pemasukan/Pengeluaran tiles on Beranda while already on Riwayat.
  $effect(() => {
    kindF = initialKind;
  });

  onMount(() => {
    if (!sentinel) return;
    const io = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) limit += 60;
    }, { rootMargin: '400px' });
    io.observe(sentinel);
    return () => io.disconnect();
  });

  const items = $derived.by<PickItem[]>(() => {
    if (pick === 'account') return ledger.accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, label: a.name, icon: a.icon === 'wallet' ? 'wallet' : a.icon, colour: a.colour }));
    if (pick === 'category') {
      const out: PickItem[] = [];
      for (const p of ledger.categories.filter((c) => !c.parent_id && !c.archived)) {
        out.push({ id: p.id, label: p.name, icon: p.icon, colour: p.colour });
        for (const c of ledger.categories.filter((x) => x.parent_id === p.id && !x.archived)) out.push({ id: c.id, label: c.name, icon: c.icon, colour: c.colour, depth: 1 });
      }
      return out;
    }
    if (pick === 'member') return ledger.members.map((m) => ({ id: m.id, label: m.display_name, icon: 'user', colour: m.colour }));
    if (pick === 'tag') return ledger.tags.map((tg) => ({ id: tg.id, label: tg.name, icon: 'tag', colour: tg.colour }));
    return [];
  });
  const pickTitle = $derived({ '': '', account: t('Dompet', 'Account'), category: t('Kategori', 'Category'), member: t('Oleh', 'By'), tag: t('Tag', 'Tag') }[pick]);
  function open(p: typeof pick) {
    pick = p;
    pickOpen = true;
  }
  function onpick(id: string) {
    if (pick === 'account') accountF = id;
    else if (pick === 'category') categoryF = id;
    else if (pick === 'member') memberF = id;
    else if (pick === 'tag') tagF = id;
  }
  function clearFilters() {
    kindF = 'all';
    accountF = categoryF = memberF = tagF = '';
  }
  const value = $derived({ '': '', account: accountF, category: categoryF, member: memberF, tag: tagF }[pick]);
  const KINDS: { id: KindFilter; label: string }[] = $derived([
    { id: 'all', label: t('Semua', 'All') }, { id: 'expense', label: t('Pengeluaran', 'Expense') }, { id: 'income', label: t('Pemasukan', 'Income') }, { id: 'transfer', label: t('Transfer', 'Transfer') }
  ]);
</script>

<div class="bd-page" style="gap:var(--space-4)">
  {#if !compactHeader}
    <div class="strip" data-testid="month-strip">
      <div class="bd-stat"><span class="bd-stat__label">{t('Pemasukan', 'Income')}</span><span class="bd-amount bd-amount--income" style="font-weight:600">{formatMoney(totals.income, 'IDR', { compact: true })}</span></div>
      <div class="bd-stat"><span class="bd-stat__label">{t('Pengeluaran', 'Expense')}</span><span class="bd-amount" style="font-weight:600">{formatMoney(totals.expense, 'IDR', { compact: true })}</span></div>
      <div class="bd-stat"><span class="bd-stat__label">{t('Selisih', 'Net')}</span><span class="bd-amount {totals.net >= 0 ? 'bd-amount--income' : ''}" style="font-weight:600">{formatMoney(totals.net, 'IDR', { compact: true, sign: true })}</span></div>
    </div>
    <div class="bd-chips" aria-label={t('Filter', 'Filter')}>
      {#each KINDS as k (k.id)}
        <button type="button" class="bd-chip" aria-pressed={kindF === k.id} onclick={() => (kindF = k.id)}>{k.label}</button>
      {/each}
      <button type="button" class="bd-chip" aria-pressed={!!accountF} onclick={() => open('account')}>{accountF ? (ledger.account(accountF)?.name ?? t('Dompet', 'Account')) : t('Dompet', 'Account')}</button>
      <button type="button" class="bd-chip" aria-pressed={!!categoryF} onclick={() => open('category')}>{categoryF ? (ledger.category(categoryF)?.name ?? t('Kategori', 'Category')) : t('Kategori', 'Category')}</button>
      <button type="button" class="bd-chip" aria-pressed={!!memberF} onclick={() => open('member')}>{memberF ? (ledger.member(memberF)?.display_name ?? t('Oleh', 'By')) : t('Oleh', 'By')}</button>
      <button type="button" class="bd-chip" aria-pressed={!!tagF} onclick={() => open('tag')}>{tagF ? (ledger.tags.find((tg) => tg.id === tagF)?.name ?? t('Tag', 'Tag')) : t('Tag', 'Tag')}</button>
    </div>
  {/if}

  {#if !ledger.ready}
    <Skeleton variant="block" /><Skeleton variant="text" /><Skeleton variant="text" />
  {:else if filtered.length === 0}
    {#if monthTx.length === 0}
      <EmptyState
        icon="receipt" title={t('Belum ada transaksi pada ', 'No entries in ') + monthName(month)} body={t('Catat pengeluaran pertama bulan ini untuk mengisi anggaran dan statistik.', 'Record the first spending this month so budgets and statistics start filling in.')}
        actionLabel={t('Catat transaksi', 'Record transaction')} onaction={() => ui.openAdd()}
      />
    {:else}
      <EmptyState icon="filter" title={t('Tidak ada transaksi yang cocok', 'Nothing matches')} body={t('Coba hapus satu filter.', 'Try removing one filter.')} actionLabel={t('Hapus semua filter', 'Clear filters')} onaction={clearFilters} />
    {/if}
  {:else}
    <div class="bd-card" data-testid="tx-list">
      {#each groups as g (g.date)}
        <div class="bd-group-head" data-testid="day-head" data-date={g.date}>
          <span>{formatDate(g.date, { weekday: true, short: true })}</span>
          <span class="bd-amount">{formatMoney(g.net, 'IDR', { sign: true, compact: true })}</span>
        </div>
        {#each g.rows as tx, i (tx.id)}
          <div in:flyIn={{ y: 8, delay: stagger(i) }}><TxRow tx={tx} /></div>
        {/each}
      {/each}
    </div>
    {#if filtered.length > 200}<div class="bd-caption" style="text-align:center">{Math.min(limit, filtered.length)} {t('dari', 'of')} {filtered.length} {t('transaksi', 'transactions')}</div>{/if}
  {/if}
  <div bind:this={sentinel} style="height:1px">
    {#if hasMore}<Button variant="ghost" block onclick={() => (limit += 60)}>{t('Tampilkan lebih banyak', 'Show more')}</Button>{/if}
  </div>
</div>

<PickSheet bind:open={pickOpen} title={pickTitle} {items} {value} {onpick} search={pick === 'category' || pick === 'tag'} empty={t('Belum ada pilihan.', 'No options yet.')} />

<style>
  .strip {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
</style>
