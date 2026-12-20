<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import CategoryManager from '$lib/features/categories/CategoryManager.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Kategori', 'Categories'))}</title></svelte:head>

<BackHeader title={t('Kategori', 'Categories')} back="/lainnya" />
<CategoryManager />
