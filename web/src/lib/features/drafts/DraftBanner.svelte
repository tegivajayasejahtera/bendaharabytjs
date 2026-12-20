<script lang="ts">
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  // Calm notice at the top of a sheet whose fields were restored from a draft (feedback 11).
  // "Mulai baru" empties the form and drops the draft, so the member can start over on purpose.
  let { onrestart }: { onrestart: () => void } = $props();
</script>

<div data-testid="draft-banner">
  <Alert tone="info">
    {t('Draf dilanjutkan', 'Draft resumed')}
    {#snippet action()}
      <Button variant="ghost" size="sm" onclick={onrestart}>{t('Mulai baru', 'Start over')}</Button>
    {/snippet}
  </Alert>
</div>
