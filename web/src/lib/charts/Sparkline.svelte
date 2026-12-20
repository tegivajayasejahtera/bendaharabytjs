<script lang="ts">
  import { Draw, inview } from './draw.svelte';
  import { linePath, linearScale } from './scale';
  import { t } from '$lib/i18n/lang.svelte';

  let { values, width = 84, height = 28, colour = 'var(--color-accent)', ariaLabel }: { values: number[]; width?: number; height?: number; colour?: string; ariaLabel?: string } = $props();
  const draw = new Draw(700);
  const d = $derived.by(() => {
    if (values.length < 2) return '';
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const y = linearScale(lo, hi === lo ? lo + 1 : hi, height - 3, 3);
    return linePath(values.map((v, i) => ({ x: 2 + ((width - 4) * i) / (values.length - 1), y: y(v) })));
  });
</script>

<svg class="bd-chart" viewBox="0 0 {width} {height}" {width} {height} role="img" aria-label={ariaLabel || t('Tren', 'Trend')} use:inview={draw}>
  {#if d}<path {d} fill="none" pathLength="1" style="stroke:{colour}" stroke-width="2" stroke-dasharray="1" stroke-dashoffset={1 - draw.p} stroke-linecap="round" stroke-linejoin="round" />{/if}
</svg>
