<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import Wizard from '$lib/features/setup/Wizard.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Mulai', 'Get started'))}</title></svelte:head>

<Wizard />
