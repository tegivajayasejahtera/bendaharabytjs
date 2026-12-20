<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import SettingsView from '$lib/features/settings/SettingsView.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Pengaturan', 'Settings'))}</title></svelte:head>

<BackHeader title={t('Pengaturan', 'Settings')} back="/lainnya" />
<SettingsView />
