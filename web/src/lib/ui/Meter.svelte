<script lang="ts">
  import { onMount } from 'svelte';
  import { isReduced } from '$lib/motion/reduced.svelte';
  let {
    value, max = 100, status = 'accent', label
  }: { value: number; max?: number; status?: 'accent' | 'ok' | 'warn' | 'over'; label?: string } = $props();
  const ratio = $derived(max > 0 ? Math.min(1, Math.max(0, value / max)) : value > 0 ? 1 : 0);
  let shown = $state(0);
  onMount(() => {
    if (isReduced()) shown = ratio;
    else requestAnimationFrame(() => requestAnimationFrame(() => (shown = ratio)));
  });
  $effect(() => {
    shown = ratio;
  });
</script>

<div class="bd-meter {status === 'accent' ? '' : 'bd-meter--' + status}" role="progressbar" aria-valuemin="0" aria-valuemax={max} aria-valuenow={Math.min(value, max)} aria-label={label}>
  <div class="bd-meter__bar" style="transform:scaleX({shown})"></div>
</div>
