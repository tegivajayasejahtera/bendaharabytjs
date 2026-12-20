<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import ConflictList from '$lib/features/conflicts/ConflictList.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Konflik', 'Conflicts'))}</title></svelte:head>

<BackHeader title={t('Konflik', 'Conflicts')} back="/lainnya" />
<ConflictList />
