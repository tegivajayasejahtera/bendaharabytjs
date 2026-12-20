<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import TagManager from '$lib/features/tags/TagManager.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Tag', 'Tags'))}</title></svelte:head>

<BackHeader title={t('Tag', 'Tags')} back="/lainnya" />
<TagManager />
