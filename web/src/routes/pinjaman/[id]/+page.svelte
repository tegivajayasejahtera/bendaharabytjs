<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import LoanDetail from '$lib/features/loans/LoanDetail.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  const id = $derived(page.params.id ?? '');
</script>

<svelte:head><title>{pageTitle(t('Pinjaman', 'Loans'))}</title></svelte:head>

<BackHeader title={ledger.get('loans', id)?.counterparty ?? t('Pinjaman', 'Loans')} back="/pinjaman" />
<LoanDetail loanId={id} />
