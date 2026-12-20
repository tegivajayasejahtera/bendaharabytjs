<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import NetWorthView from '$lib/features/networth/NetWorthView.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Kekayaan bersih', 'Net worth'))}</title></svelte:head>

<BackHeader title={t('Kekayaan bersih', 'Net worth')} back="/lainnya" />
<NetWorthView />
