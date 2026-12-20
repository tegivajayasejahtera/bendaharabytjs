<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import TxDetail from '$lib/features/transactions/TxDetail.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Detail transaksi', 'Transaction details'))}</title></svelte:head>

<TxDetail id={page.params.id ?? ''} />
