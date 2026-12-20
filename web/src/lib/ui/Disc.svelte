<script lang="ts">
  import Icon from './Icon.svelte';
  let { icon = 'circle-ellipsis', colour = 'cat-0', size = 'md', label }: { icon?: string; colour?: string; size?: 'sm' | 'md' | 'lg'; label?: string } = $props();
</script>

<span class="bd-disc bd-c-{colour} {size === 'sm' ? 'bd-disc--sm' : size === 'lg' ? 'bd-disc--lg' : ''}" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}><Icon name={icon} /></span>
