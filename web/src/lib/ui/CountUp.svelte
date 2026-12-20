<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { Tween } from 'svelte/motion';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { formatMoney } from '$lib/i18n/format';
  let {
    value, format = (n: number) => formatMoney(n, 'IDR'), duration = 600, class: cls = ''
  }: { value: number; format?: (n: number) => string; duration?: number; class?: string } = $props();
  const tw = new Tween(0, { easing: cubicOut });
  $effect(() => {
    const v = value;
    tw.set(v, { duration: isReduced() ? 0 : duration });
  });
</script>

<span class="bd-num bd-num {cls}" aria-label={format(value)} data-value={value}>{format(Math.round(tw.current))}</span>