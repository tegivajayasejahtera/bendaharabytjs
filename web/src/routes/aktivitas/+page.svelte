<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import PullToRefresh from '$lib/ui/PullToRefresh.svelte';
  import ActivityList from '$lib/features/audit/ActivityList.svelte';
  import { sync } from '$lib/sync/engine';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Aktivitas', 'Activity'))}</title></svelte:head>

<BackHeader title={t('Aktivitas', 'Activity')} back="/lainnya" />
<PullToRefresh onrefresh={() => sync.runNow()}>
  <ActivityList />
</PullToRefresh>
