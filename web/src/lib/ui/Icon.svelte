<script lang="ts">
  import { iconMarkup } from './icons/registry';
  let { name, size, class: cls = '', label }: { name: string; size?: number | 'sm' | 'lg'; class?: string; label?: string } = $props();
  const px = $derived(typeof size === 'number' ? size : undefined);
</script>

<svg
  class="bd-icon {size === 'sm' ? 'bd-icon--sm' : size === 'lg' ? 'bd-icon--lg' : ''} {cls}"
  viewBox="0 0 24 24"
  width={px}
  height={px}
  aria-hidden={label ? undefined : 'true'}
  role={label ? 'img' : undefined}
  aria-label={label}
  focusable="false"
>{@html iconMarkup(name)}</svg>
