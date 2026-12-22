<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import GoalDetail from '$lib/features/goals/GoalDetail.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  const id = $derived(page.params.id ?? '');
</script>

<svelte:head><title>{pageTitle(t('Detail target', 'Goal details'))}</title></svelte:head>

<BackHeader title={ledger.get('goals', id)?.name ?? t('Detail target', 'Goal details')} back="/tujuan" />
<GoalDetail goalId={id} />
