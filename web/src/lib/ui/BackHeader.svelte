<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ui } from '$lib/stores/ui.svelte';
  let { title, back, actions }: { title: string; back?: string; actions?: Snippet } = $props();
  // Renders nothing in place: the app shell shows a back header built from this registration.
  $effect(() => {
    ui.header = { title, back, actions };
    return () => {
      ui.header = null;
    };
  });
</script>
