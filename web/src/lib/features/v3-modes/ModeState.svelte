<script lang="ts">
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    loading = false,
    error = '',
    onretry,
    label = ''
  }: { loading?: boolean; error?: string; onretry?: () => void; label?: string } = $props();

  const shownLabel = $derived(label || t('Memuat data…', 'Loading data…'));
</script>

{#if loading}
  <div class="v3-skel" role="status" aria-label={shownLabel}>
    <Skeleton variant="block" height="88px" />
    <Skeleton variant="block" height="88px" />
  </div>
{:else if error}
  <div class="v3-fields">
    <Alert tone="error" title={t('Gagal memuat data', 'Failed to load data')}>{error}</Alert>
    {#if onretry}
      <div class="v3-actions">
        <Button variant="secondary" icon="refresh" onclick={onretry}>{t('Coba lagi', 'Try again')}</Button>
      </div>
    {/if}
  </div>
{/if}
