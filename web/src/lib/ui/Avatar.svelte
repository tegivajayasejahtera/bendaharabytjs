<script lang="ts">
  let { name = '', size = 'md', colour, src }: { name?: string; size?: 'sm' | 'md' | 'lg'; colour?: string; src?: string } = $props();
  const initials = $derived(name.trim().slice(0, 1).toUpperCase());
</script>

<span class="bd-avatar {size !== 'md' ? 'bd-avatar--' + size : ''} {colour ? 'bd-c-' + colour : ''}"
  style={colour ? 'background:color-mix(in srgb, var(--c) 18%, var(--color-surface));color:var(--c)' : undefined}>
  {#if src}<img {src} alt={name} />{:else}{initials}{/if}
</span>
