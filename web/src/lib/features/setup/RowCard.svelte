<script lang="ts">
  import type { Snippet } from 'svelte';
  import IconButton from '$lib/ui/IconButton.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  let { title, onremove, children, removable = true }: { title: string; onremove?: () => void; children: Snippet; removable?: boolean } = $props();
</script>

<div class="bd-card bd-card--pad bd-page" style="gap:var(--space-3)" data-testid="wizard-row">
  <div class="bd-row" style="justify-content:space-between">
    <strong>{title}</strong>
    {#if removable && onremove}<IconButton icon="trash" label={t('Hapus baris', 'Remove row')} onclick={onremove} />{/if}
  </div>
  {@render children()}
</div>
