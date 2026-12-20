<script lang="ts">
  import Avatar from './Avatar.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  let { id, size = 'sm' }: { id: string | null | undefined; size?: 'sm' | 'md' | 'lg' } = $props();
  const m = $derived(ledger.member(id));
</script>

<Avatar name={m?.display_name ?? '?'} colour={m?.colour ?? 'cat-0'} {size} />
