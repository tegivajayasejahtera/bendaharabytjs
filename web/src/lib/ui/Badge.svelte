<script lang="ts">
  import type { Snippet } from 'svelte';
  let { tone = 'neutral', children, class: cls = '' }: { tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'error'; children?: Snippet; class?: string } = $props();
</script>

<span class="bd-badge bd-badge--{tone} {cls}">{@render children?.()}</span>
