<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import Tabs from '$lib/ui/Tabs.svelte';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import PullToRefresh from '$lib/ui/PullToRefresh.svelte';
  import FeatureSlot from '$lib/ui/FeatureSlot.svelte';
  import TxList from '$lib/features/transactions/TxList.svelte';
  import CalendarMonth from '$lib/features/transactions/CalendarMonth.svelte';
  import MonthlyTable from '$lib/features/transactions/MonthlyTable.svelte';
  import SearchView from '$lib/features/search/SearchView.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { sync } from '$lib/sync/engine';
  import { flyIn } from '$lib/motion/transitions';
  import { t } from '$lib/i18n/lang.svelte';

  const TABS = $derived([
    { id: 'harian', label: t('Harian', 'Daily') }, { id: 'kalender', label: t('Kalender', 'Calendar') }, { id: 'bulanan', label: t('Bulanan', 'Monthly') }, { id: 'statistik', label: t('Statistik', 'Statistics') }
  ]);
  const tab = $derived(TABS.some((t) => t.id === page.url.searchParams.get('tab')) ? page.url.searchParams.get('tab')! : 'harian');
  const month = $derived(ui.month);
  // Beranda cards deep-link here with the matching kind chip already active.
  const jenis = $derived(page.url.searchParams.get('jenis'));
  const initialKind = $derived(jenis === 'income' || jenis === 'expense' || jenis === 'transfer' ? jenis : 'all');
  let searchOpen = $state(false);

  // The old /cari entry point now opens the search sheet on top of Riwayat.
  $effect(() => {
    if (page.url.searchParams.get('cari') === '1') searchOpen = true;
  });

  function closeSearch() {
    searchOpen = false;
    const u = new URL(page.url);
    if (!u.searchParams.has('cari')) return;
    u.searchParams.delete('cari');
    void goto(base + u.pathname.slice(base.length) + u.search, { replaceState: true, keepFocus: true, noScroll: true });
  }

  function setTab(id: string) {
    const u = new URL(page.url);
    u.searchParams.set('tab', id);
    void goto(base + u.pathname.slice(base.length) + u.search, { replaceState: true, keepFocus: true, noScroll: true });
  }
  const dx = $derived(ui.monthDir === 'forward' ? 24 : ui.monthDir === 'back' ? -24 : 0);
</script>

<svelte:head><title>{pageTitle(t('Riwayat', 'History'))}</title></svelte:head>

<PullToRefresh onrefresh={() => sync.runNow()}>
  <div class="bd-page" style="gap:var(--space-4)">
    <button type="button" class="rt-search" onclick={() => (searchOpen = true)} data-testid="riwayat-search">
      <Icon name="search" size="sm" />
      <span>{t('Cari transaksi, kategori, dompet, atau tag…', 'Search transactions, categories, accounts, tags…')}</span>
    </button>
    {#if tab !== 'statistik'}
      <!-- The period is page content now, not a header control (2026-12-12). Statistik has its own picker. -->
      <MonthSwitcher variant="caption" value={month} onchange={(m) => ui.setMonth(m)} />
    {/if}
    <Tabs items={TABS} value={tab} onchange={setTab} label={t('Tampilan riwayat', 'History view')} />
    {#key tab + '|' + month}
      <div in:flyIn={{ x: dx, y: 0, duration: 200 }}>
        {#if tab === 'harian'}
          <TxList {month} {initialKind} />
        {:else if tab === 'kalender'}
          <CalendarMonth {month} />
        {:else if tab === 'bulanan'}
          <MonthlyTable />
        {:else}
          <FeatureSlot feature="stats" name="StatsView" props={{ month }} />
        {/if}
      </div>
    {/key}
  </div>
</PullToRefresh>

<Sheet bind:open={searchOpen} title={t('Cari transaksi', 'Search transactions')} label={t('Cari transaksi', 'Search transactions')} onclose={closeSearch}>
  <SearchView />
</Sheet>

<style>
  .rt-search {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--bd-touch);
    padding: 0 var(--space-4);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text-muted);
    font-size: var(--text-body-size);
    text-align: left;
    cursor: text;
  }
  .rt-search:hover {
    border-color: var(--color-border-strong);
  }
</style>
