<script lang="ts">
  import { onMount } from 'svelte';
  import { Draw, inview } from './draw.svelte';
  import { niceTicks, linearScale, axisLabel, staggerP, isTap, togglePinned, readoutText } from './scale';
  import { t } from '$lib/i18n/lang.svelte';

  export interface BarDatum { label: string; a: number; b?: number; title?: string }
  let {
    data, colours = ['var(--color-success)', 'var(--color-accent)'], names, highlight = -1,
    selected = $bindable(null), onlong, format, height = 176, ariaLabel
  }: {
    data: BarDatum[]; colours?: [string, string]; names?: [string, string]; highlight?: number; selected?: number | null;
    onlong?: (i: number) => void; format: (n: number) => string; height?: number; ariaLabel?: string;
  } = $props();

  const resolvedNames = $derived(names ?? [t('Pemasukan', 'Income'), t('Pengeluaran', 'Expense')]);
  const W = 340;
  const padL = 38;
  const padB = 22;
  const padT = 8;
  const draw = new Draw(700);
  const paired = $derived(data.some((d) => d.b !== undefined));
  const max = $derived(Math.max(1, ...data.map((d) => Math.max(d.a, d.b ?? 0))));
  const ticks = $derived(niceTicks(max, 4));
  const top = $derived(ticks[ticks.length - 1]);
  const y = $derived(linearScale(0, top, height - padB, padT));
  const gw = $derived((W - padL) / Math.max(1, data.length));
  const bw = $derived(paired ? Math.min(14, gw * 0.34) : Math.min(22, gw * 0.55));

  let root: HTMLDivElement | undefined = $state();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fired = false;
  /** The press in flight, so a tap can be told apart from a long-press or a drag. */
  let press: { i: number; x: number; y: number; t: number } | null = null;

  function down(i: number, e: PointerEvent) {
    fired = false;
    press = { i, x: e.clientX, y: e.clientY, t: Date.now() };
    if (!onlong) return;
    timer = setTimeout(() => {
      fired = true;
      onlong(i);
    }, 500);
  }
  function up(i: number, e: PointerEvent) {
    clearTimeout(timer);
    const p = press;
    press = null;
    if (!p || fired || p.i !== i) return;
    if (!isTap(e.clientX - p.x, e.clientY - p.y, Date.now() - p.t)) return;
    // Tap keeps the tooltip visible (tap the same bar again to hide it); a hold has already navigated.
    selected = togglePinned(selected, i);
  }
  function cancel() {
    clearTimeout(timer);
    press = null;
  }
  function key(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const cur = selected ?? data.length;
    selected = Math.max(0, Math.min(data.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
  }

  /** The visible tip's numbers as one sentence, announced through the aria-live region. */
  const readout = $derived.by(() => {
    if (selected == null || !data[selected]) return '';
    const d = data[selected];
    const parts = [{ name: resolvedNames[0], value: format(d.a) }];
    if (paired) parts.push({ name: resolvedNames[1], value: format(d.b ?? 0) });
    return readoutText(d.title ?? d.label, parts);
  });

  // The readout stays until the user taps elsewhere or scrolls the chart out of view (2026-12-12).
  onMount(() => {
    const outside = (e: PointerEvent) => {
      if (selected == null) return;
      const target = e.target;
      if (!root || !(target instanceof Node) || !root.contains(target)) selected = null;
    };
    const scrolled = () => {
      if (selected == null || !root) return;
      const r = root.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= window.innerHeight) selected = null;
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scrolled, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scrolled, { capture: true });
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  bind:this={root}
  use:inview={draw}
  role="group"
  aria-label={(ariaLabel || t('Diagram batang', 'Bar chart')) + t(' Tekan tombol panah kiri atau kanan untuk memilih bulan.', ' Use the left and right arrow keys to select a month.')}
  tabindex="0"
  onkeydown={key}
  class="bars"
>
  <!-- Each slot is the touch target (whole column, full chart height); touch-action:pan-y keeps page
       scrolling and the user-select/touch-callout guards stop a hold from selecting text or opening a
       menu (2026-12-12). -->
  <svg
    class="bd-chart"
    viewBox="0 0 {W} {height}"
    role="img"
    aria-label={ariaLabel || t('Diagram batang', 'Bar chart')}
    style="touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none"
  >
    {#each ticks as tick (tick)}
      <line x1={padL} x2={W} y1={y(tick)} y2={y(tick)} style="stroke:var(--color-border)" stroke-width="1" stroke-dasharray={tick === 0 ? undefined : '2 3'} />
      <text x={padL - 6} y={y(tick) + 3.5} text-anchor="end">{axisLabel(tick)}</text>
    {/each}
    {#each data as d, i (i)}
      {@const gx = padL + gw * i + gw / 2}
      {@const p = staggerP(draw.p, i, data.length, 0.6)}
      {@const dim = selected != null && selected !== i}
      <g style="opacity:{dim ? 0.4 : 1};transition:opacity 140ms">
        {#if paired}
          <rect x={gx - bw - 1} width={bw} y={y(d.a * p)} height={Math.max(0, y(0) - y(d.a * p))} rx="2" style="fill:{colours[0]}" />
          <rect x={gx + 1} width={bw} y={y((d.b ?? 0) * p)} height={Math.max(0, y(0) - y((d.b ?? 0) * p))} rx="2" style="fill:{colours[1]}" />
        {:else}
          <rect x={gx - bw / 2} width={bw} y={y(d.a * p)} height={Math.max(0, y(0) - y(d.a * p))} rx="2" style="fill:{colours[1]}" />
        {/if}
      </g>
      <text x={gx} y={height - 6} text-anchor="middle" style="font-weight:{highlight === i ? 700 : 400};fill:{highlight === i ? 'var(--color-text)' : 'var(--color-text-muted)'}">{d.label}</text>
      <rect
        x={padL + gw * i} y={0} width={gw} height={height} fill="transparent" style="cursor:pointer" aria-hidden="true"
        onpointerdown={(e) => down(i, e)} onpointerup={(e) => up(i, e)} onpointerleave={cancel} onpointercancel={cancel}
      />
    {/each}
  </svg>
  <!-- Same wording as the visible tip, for screen readers (the visual tip is not live). -->
  <p class="bd-visually-hidden" aria-live="polite">{readout}</p>
  <div class="tip" style="min-height:24px">
    {#if selected != null && data[selected]}
      <strong>{data[selected].title ?? data[selected].label}</strong>
      <span><i style="background:{colours[0]}"></i>{resolvedNames[0]} {format(data[selected].a)}</span>
      {#if paired}<span><i style="background:{colours[1]}"></i>{resolvedNames[1]} {format(data[selected].b ?? 0)}</span>{/if}
    {:else}
      <span class="bd-caption">{t('Ketuk batang untuk melihat nilai.', 'Tap a bar to see its value.')}</span>
    {/if}
  </div>
</div>

<style>
  .bars:focus-visible {
    outline: var(--focus-width) solid var(--color-focus-ring);
    outline-offset: var(--focus-offset);
  }
  .tip {
    display: flex;
    flex-wrap: wrap;
    gap: 4px var(--space-3);
    align-items: center;
    font-size: var(--text-sm-size);
    margin-top: var(--space-2);
  }
  .tip i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 6px;
  }
</style>
