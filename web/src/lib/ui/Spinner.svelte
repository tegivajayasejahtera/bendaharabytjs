<script lang="ts">
  import { t } from '$lib/i18n/lang.svelte';
  let { large = false, label = '' }: { large?: boolean; label?: string } = $props();
</script>

<span class="bd-spinner {large ? 'bd-spinner--lg' : ''}" role="status" aria-label={label || t('Memproses', 'Processing')}></span>
