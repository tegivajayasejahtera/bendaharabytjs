<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import '$lib/features/v3-wealth/wealth.css';
  import { pageTitle } from '$lib/i18n/strings';
  import Tabs from '$lib/ui/Tabs.svelte';
  import AssetTab from '$lib/features/v3-wealth/AssetTab.svelte';
  import InvestmentTab from '$lib/features/v3-wealth/InvestmentTab.svelte';
  import EmergencyTab from '$lib/features/v3-wealth/EmergencyTab.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let tab = $state('aset');
  const tabs = $derived([
    { id: 'aset', label: t('Aset Tetap', 'Fixed Assets') },
    { id: 'investasi', label: t('Investasi', 'Investments') },
    { id: 'darurat', label: t('Dana Darurat', 'Emergency Fund') }
  ]);
</script>

<svelte:head><title>{pageTitle(t('Aset & Investasi', 'Assets & Investments'))}</title></svelte:head>

<div class="bd-page vw-page">
  <div class="vw-tabs">
    <Tabs items={tabs} bind:value={tab} fill label={t('Bagian aset dan investasi', 'Assets and investments sections')} />
  </div>
  {#if tab === 'aset'}
    <AssetTab />
  {:else if tab === 'investasi'}
    <InvestmentTab />
  {:else}
    <EmergencyTab />
  {/if}
</div>
