<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import Skeleton from '$lib/ui/Skeleton.svelte';

  // Search moved out of the tab bar: it now lives at the top of Riwayat only. Keep this
  // URL working for old links/bookmarks by opening the search sheet there.
  onMount(() => {
    void goto(base + '/riwayat?cari=1', { replaceState: true });
  });
</script>

<div class="bd-page" aria-hidden="true"><Skeleton variant="block" /><Skeleton variant="text" /></div>
