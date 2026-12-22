<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { onMount } from 'svelte';
  import PullToRefresh from '$lib/ui/PullToRefresh.svelte';
  import AccountList from '$lib/features/accounts/AccountList.svelte';
  import { sync } from '$lib/sync/engine';
  import { t } from '$lib/i18n/lang.svelte';

  let autoNew = $state(false);
  onMount(() => {
    autoNew = new URL(location.href).searchParams.get('tambah') === '1';
  });
</script>

<svelte:head><title>{pageTitle(t('Dompet', 'Accounts'))}</title></svelte:head>

<PullToRefresh onrefresh={() => sync.runNow()}><AccountList {autoNew} /></PullToRefresh>
