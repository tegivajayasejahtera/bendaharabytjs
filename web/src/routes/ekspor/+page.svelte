<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import ExportView from '$lib/features/export/ExportView.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Ekspor & cadangan', 'Export & backup'))}</title></svelte:head>

<BackHeader title={t('Ekspor & cadangan', 'Export & backup')} back="/lainnya" />
<ExportView />
