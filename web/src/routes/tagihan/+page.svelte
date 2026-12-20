<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import RecurringList from '$lib/features/recurring/RecurringList.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Tagihan rutin', 'Recurring bills'))}</title></svelte:head>

<BackHeader title={t('Tagihan rutin', 'Recurring bills')} back="/lainnya" />
<RecurringList />
