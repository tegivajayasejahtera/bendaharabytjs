<script lang="ts">
  import { onMount } from 'svelte';
  import { Draw, inview } from './draw.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  import { niceMax, niceTicks, niceAxis, linearScale, axisLabel, linePath, areaPath, nearestIndex, clamp, isTap, togglePinned, readoutText } from './scale';

  export interface LineSeries { id: string; name: string; values: (number | null)[]; colour: string; dashed?: boolean; area?: boolean; width?: number }
  let {
    series, xLabels = [], xTitles = [], format, height = 170, ref, ariaLabel, labelEvery = 1, yMin = 0, zeroLine = false, restartKey
  }: {
    series: LineSeries[]; xLabels?: string[]; xTitles?: string[]; format: (n: number) => string; height?: number;
    ref?: { value: number; colour: string; label: string }; ariaLabel?: string; labelEvery?: number; yMin?: number | 'auto'; zeroLine?: boolean; restartKey?: string | number;
  } = $props();

  const uid = $props.id();
  const W = 340;
  const padL = 38;
  const padR = 10;
  const padB = 22;
  const padT = 10;
  const draw = new Draw(700);
  let lastKey: string | number | undefined;
  let firstRun = true;
  $effect(() => {
    const k = restartKey;
    if (firstRun) {
      firstRun = false;
      lastKey = k;
      return;
    }
    if (k !== lastKey) {
      lastKey = k;
      draw.restart();
    }
  });

  const n = $derived(Math.max(2, ...series.map((s) => s.values.length), xLabels.length));
  const all = $derived(series.flatMap((s) => s.values).filter((v): v is number => v != null).concat(ref ? [ref.value] : []));
  const dataMax = $derived(Math.max(1, ...all));
  const dataMin = $derived(Math.min(...(all.length ? all : [0])));
  const axis = $derived.by(() => {
    if (zeroLine && dataMin < 0) return niceAxis(dataMin, dataMax, 4);
    if (yMin === 'auto' && dataMin > 0) {
      const span = Math.max(dataMax - dataMin, dataMax * 0.05, 1);
      const step = niceMax(span) / 4;
      const lo = Math.floor(dataMin / step) * step;
      const n = Math.max(2, Math.ceil((dataMax - lo) / step));
      return { lo, ticks: Array.from({ length: n + 1 }, (_, i) => lo + step * i) };
    }
    const lo = Math.min(yMin === 'auto' ? 0 : yMin, dataMin, 0);
    return { lo, ticks: niceTicks(dataMax - lo, 4).map((t) => t + lo) };
  });
  const ticks = $derived(axis.ticks);
  const top = $derived(ticks[ticks.length - 1]);
  const y = $derived(linearScale(axis.lo, top, height - padB, padT));
  /** Draw the area down to the zero line (not the frame bottom) when values go negative. */
  const zeroLineY = $derived(zeroLine && dataMin < 0 ? y(0) : null);
  const xs = $derived(Array.from({ length: n }, (_, i) => padL + ((W - padL - padR) * i) / (n - 1)));

  const paths = $derived(
    series.map((s) => {
      const pts = s.values.map((v, i) => (v == null ? null : { x: xs[i], y: y(v) }));
      return { id: s.id, d: linePath(pts), area: s.area ? areaPath(pts, zeroLineY ?? height - padB) : '', last: [...pts].reverse().find((p) => p) ?? null };
    })
  );

  let root: HTMLDivElement | undefined = $state();
  let svg: SVGSVGElement | undefined = $state();
  /** Scrubbing index: follows the mouse, or a finger dragging across the plot. */
  let hover = $state<number | null>(null);
  /** Tapped/clicked index: the readout stays after the pointer lifts (2026-12-12). */
  let pinned = $state<number | null>(null);
  /** The press in flight, so a tap can be told apart from a scrub. */
  let press: { x: number; y: number; t: number } | null = null;
  const sel = $derived(hover ?? pinned);

  function indexAt(e: PointerEvent): number | null {
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    if (r.width <= 0) return null;
    const x = ((e.clientX - r.left) / r.width) * W;
    return nearestIndex(xs, clamp(x, padL, W - padR));
  }

  function move(e: PointerEvent) {
    const i = indexAt(e);
    if (i != null) hover = i;
  }

  function down(e: PointerEvent) {
    press = { x: e.clientX, y: e.clientY, t: Date.now() };
    // Desktop scrubbing still starts on press; a touch shows its readout when the tap lands.
    if (e.pointerType === 'mouse') move(e);
  }

  function up(e: PointerEvent) {
    const p = press;
    press = null;
    const i = indexAt(e);
    hover = null;
    if (!p || i == null) return;
    // Tap: pin the same readout hover shows (a second tap on that point unpins it).
    // Horizontal scrub: pin where the pointer stopped, so lifting the finger cannot hide it.
    pinned = isTap(e.clientX - p.x, e.clientY - p.y, Date.now() - p.t) ? togglePinned(pinned, i) : i;
  }

  function leave() {
    press = null;
    hover = null;
  }

  // A pinned readout lives until the user taps elsewhere or scrolls the chart out of view.
  onMount(() => {
    const outside = (e: PointerEvent) => {
      if (pinned == null) return;
      const t = e.target;
      if (!root || !(t instanceof Node) || !root.contains(t)) pinned = null;
    };
    const scrolled = () => {
      if (pinned == null || !root) return;
      const r = root.getBoundingClientRect();
      if (r.bottom <= 0 || r.top >= window.innerHeight) pinned = null;
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', scrolled, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', scrolled, { capture: true });
    };
  });

  /** The visible tip's numbers as one sentence, announced through the aria-live region. */
  const readout = $derived.by(() => {
    if (sel == null) return '';
    const i = sel;
    return readoutText(
      xTitles[i] ?? xLabels[i] ?? '',
      series.filter((s) => s.values[i] != null).map((s) => ({ name: s.name, value: format(s.values[i] as number) }))
    );
  });

  const clipW = $derived(padL + (W - padL) * draw.p);
</script>

<div bind:this={root} use:inview={draw}>
  <!-- The whole plot is the touch target (>= 44 px tall); touch-action:pan-y keeps page scrolling
       and the user-select/touch-callout guards stop a hold from selecting text or opening a menu
       (2026-12-12). -->
  <svg
    bind:this={svg}
    class="bd-chart"
    viewBox="0 0 {W} {height}"
    role="img"
    aria-label={ariaLabel || t('Grafik garis', 'Line chart')}
    onpointermove={move}
    onpointerdown={down}
    onpointerup={up}
    onpointerleave={leave}
    onpointercancel={leave}
    style="touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none"
  >
    <defs>
      <clipPath id="clip-{uid}"><rect x="0" y="0" width={clipW} height={height} /></clipPath>
    </defs>
    {#each ticks as t (t)}
      <line
        x1={padL} x2={W - padR} y1={y(t)} y2={y(t)}
        style={zeroLineY != null && Math.abs(t) < 1e-9 ? 'stroke:var(--color-border-strong)' : 'stroke:var(--color-border)'}
        stroke-width={zeroLineY != null && Math.abs(t) < 1e-9 ? '1.25' : '1'}
        stroke-dasharray={t === axis.lo || (zeroLineY != null && Math.abs(t) < 1e-9) ? undefined : '2 3'}
      />
      <text x={padL - 6} y={y(t) + 3.5} text-anchor="end">{axisLabel(t)}</text>
    {/each}
    {#if ref}
      <line x1={padL} x2={W - padR} y1={y(ref.value)} y2={y(ref.value)} style="stroke:{ref.colour}" stroke-width="1.25" stroke-dasharray="5 3" />
      <text x={W - padR} y={y(ref.value) - 4} text-anchor="end" style="fill:{ref.colour}">{ref.label}</text>
    {/if}
    {#each xLabels as l, i (i)}
      {#if i % labelEvery === 0}<text x={xs[i]} y={height - 6} text-anchor="middle">{l}</text>{/if}
    {/each}
    <!-- Areas are painted in their own pass BEFORE every line, whatever the series order, so one
         series' fill can never hide another series' dashed comparison line. -->
    {#each series as s, si (s.id)}
      {#if paths[si].area}
        <!-- A filled area hides the dashed comparison series drawn underneath it (2026-12-11).
             Use a very light wash that fades out downwards instead of a solid block. -->
        <defs>
          <linearGradient id={'lg-area-' + si} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color:var(--color-accent);stop-opacity:0.16" />
            <stop offset="100%" style="stop-color:var(--color-accent);stop-opacity:0.02" />
          </linearGradient>
        </defs>
        <path d={paths[si].area} fill={'url(#lg-area-' + si + ')'} opacity={clamp((draw.p - 0.28) / 0.5, 0, 1)} />
      {/if}
    {/each}
    {#each series as s, si (s.id)}
      {#if s.dashed}
        <g clip-path="url(#clip-{uid})">
          <path d={paths[si].d} fill="none" style="stroke:{s.colour}" stroke-width={s.width ?? 2} stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" />
        </g>
      {:else}
        <path d={paths[si].d} fill="none" pathLength="1" style="stroke:{s.colour}" stroke-width={s.width ?? 2.5} stroke-dasharray="1" stroke-dashoffset={1 - draw.p} stroke-linecap="round" stroke-linejoin="round" />
        {#if paths[si].last}
          <circle cx={paths[si].last.x} cy={paths[si].last.y} r={4 * clamp((draw.p - 0.85) / 0.15, 0, 1)} style="fill:{s.colour}" />
        {/if}
      {/if}
    {/each}
    {#if sel != null}
      <line x1={xs[sel]} x2={xs[sel]} y1={padT} y2={height - padB} style="stroke:var(--color-border-strong)" stroke-width="1" />
      {#each series as s (s.id)}
        {#if s.values[sel] != null}<circle cx={xs[sel]} cy={y(s.values[sel] as number)} r="4" style="fill:var(--color-surface);stroke:{s.colour}" stroke-width="2" />{/if}
      {/each}
    {/if}
  </svg>
  <!-- Same wording as the visible tip, for screen readers (the visual tip is not live). -->
  <p class="bd-visually-hidden" aria-live="polite">{readout}</p>
  <div class="tip">
    {#if sel != null}
      <strong>{xTitles[sel] ?? xLabels[sel] ?? ''}</strong>
      {#each series as s (s.id)}
        {#if s.values[sel] != null}<span><i style="background:{s.colour}"></i>{s.name} {format(s.values[sel] as number)}</span>{/if}
      {/each}
    {:else}
      <span class="bd-caption">{t('Ketuk grafik atau geser jari untuk melihat nilai.', 'Tap the chart or slide your finger to see values.')}</span>
    {/if}
  </div>
</div>

<style>
  .tip {
    display: flex;
    flex-wrap: wrap;
    gap: 4px var(--space-3);
    align-items: center;
    font-size: var(--text-sm-size);
    margin-top: var(--space-2);
    min-height: 24px;
  }
  .tip i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 6px;
  }
</style>
