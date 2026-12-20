<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import GoalList from '$lib/features/goals/GoalList.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Tujuan tabungan', 'Savings goals'))}</title></svelte:head>

<BackHeader title={t('Tujuan tabungan', 'Savings goals')} back="/lainnya" />
<GoalList />
