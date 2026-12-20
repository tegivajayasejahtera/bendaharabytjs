<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import CardBill from '$lib/features/cards/CardBill.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  const id = $derived(page.params.id ?? '');
</script>

<svelte:head><title>{pageTitle(t('Tagihan kartu', 'Card bill'))}</title></svelte:head>

<BackHeader title={t('Tagihan kartu', 'Card bill')} back={'/akun/' + id} />
<CardBill accountId={id} />
