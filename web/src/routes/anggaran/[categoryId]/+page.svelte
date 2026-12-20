<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import BudgetDetail from '$lib/features/budgets/BudgetDetail.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  const id = $derived(page.params.categoryId ?? '');
</script>

<svelte:head><title>{pageTitle(t('Anggaran', 'Budgets'))}</title></svelte:head>

<BackHeader title={ledger.category(id)?.name ?? t('Anggaran', 'Budgets')} back="/anggaran" />
<BudgetDetail categoryId={id} />
