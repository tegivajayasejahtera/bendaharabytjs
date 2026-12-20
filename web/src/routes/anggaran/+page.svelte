<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import BudgetList from '$lib/features/budgets/BudgetList.svelte';
  import BalancePanel from '$lib/features/v3-budget/BalancePanel.svelte';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Anggaran', 'Budgets'))}</title></svelte:head>

<BackHeader title={t('Anggaran', 'Budgets')} back="/lainnya" />

<!-- The period control belongs to the page, not the top bar (2026-12-12). -->
<div class="ag-page">
  <MonthSwitcher variant="caption" value={ui.month} onchange={(m) => ui.setMonth(m)} />
  <BalancePanel />
  <BudgetList />
</div>

<style>
  /* The caption picker reads as the hero's period label; no extra gap before the hero. */
  .ag-page {
    display: flex;
    flex-direction: column;
  }
</style>
