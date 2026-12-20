<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import LoanList from '$lib/features/loans/LoanList.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Pinjaman', 'Loans'))}</title></svelte:head>

<BackHeader title={t('Pinjaman', 'Loans')} back="/lainnya" />
<LoanList />
