<script lang="ts">
  import Disc from './Disc.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ACCOUNT_KIND_ICON } from './icons/registry';
  let { id, size = 'md' }: { id: string | null | undefined; size?: 'sm' | 'md' | 'lg' } = $props();
  const a = $derived(ledger.account(id));
</script>

<Disc icon={a?.icon && a.icon !== 'wallet' ? a.icon : ACCOUNT_KIND_ICON[a?.kind ?? 'cash']} colour={a?.colour ?? 'cat-0'} {size} />
