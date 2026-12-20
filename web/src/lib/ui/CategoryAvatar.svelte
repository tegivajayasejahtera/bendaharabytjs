<script lang="ts">
  import Disc from './Disc.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  let { id, size = 'md' }: { id: string | null | undefined; size?: 'sm' | 'md' | 'lg' } = $props();
  const c = $derived(ledger.category(id));
</script>

<Disc icon={c?.icon ?? 'circle-ellipsis'} colour={c?.colour ?? 'cat-0'} {size} />
