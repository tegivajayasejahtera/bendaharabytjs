<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import '$lib/features/v3-wealth/wealth.css';
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import BackupView from '$lib/features/backup/BackupView.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Cadangan & admin', 'Backup & admin'))}</title></svelte:head>

<BackHeader title={t('Cadangan & admin', 'Backup & admin')} back="/preferensi" />
<BackupView />
