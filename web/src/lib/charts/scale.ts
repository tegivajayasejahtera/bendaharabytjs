// Pure chart math (SPEC §9.4, §8.7). No DOM, no stores: covered by tests/unit/features.charts.test.ts.

export interface Pt { x: number; y: number }
import { t } from '$lib/i18n/lang.svelte';

/** Round a maximum up to a "nice" axis value (1, 2, 2.5, 5, 10 x 10^n). */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const exp = Math.floor(Math.log10(max));
  const base = Math.pow(10, exp);
  const f = max / base;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * base;
}

/** Evenly spaced ticks from 0 to niceMax(max), count intervals. */
export function niceTicks(max: number, intervals = 4): number[] {
  const top = niceMax(max);
  const out: number[] = [];
  for (let i = 0; i <= intervals; i++) out.push((top / intervals) * i);
  return out;
}

/**
 * Axis for a chart that can cross zero (e.g. net cashflow): nice steps on both sides,
 * always including 0 as a tick so the zero line can be drawn.
 */
export function niceAxis(dataMin: number, dataMax: number, intervals = 4): { lo: number; ticks: number[] } {
  const hiNice = niceMax(Math.max(dataMax, 1));
  const loNice = -niceMax(Math.max(-dataMin, 1));
  const step = niceMax((hiNice - loNice) / intervals);
  let lo = Math.floor(loNice / step) * step;
  // Keep the lowest point off the frame: the minimum gets one tick of breathing room.
  if (lo === dataMin) lo -= step;
  const count = Math.max(2, Math.ceil((hiNice - lo) / step));
  return { lo, ticks: Array.from({ length: count + 1 }, (_, i) => lo + step * i) };
}

export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Axis label without currency symbol: 1500000 -> "1,5 jt". */
export function axisLabel(v: number): string {
  const a = Math.abs(v);
  const dec = (n: number) => {
    const r = Math.round(n * 10) / 10;
    return String(r).replace('.', ',');
  };
  const sign = v < 0 ? '\u2212' : '';
  if (a >= 1e9) return sign + dec(a / 1e9) + t(' M', 'B');
  if (a >= 1e6) return sign + dec(a / 1e6) + t(' jt', 'M');
  if (a >= 1e3) return sign + dec(a / 1e3) + t(' rb', 'K');
  return sign + String(Math.round(a));
}

/** Polyline path through points, skipping null gaps (each gap starts a new sub-path). */
export function linePath(points: (Pt | null)[]): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!p) {
      pen = false;
      continue;
    }
    d += (pen ? 'L' : 'M') + round1(p.x) + ' ' + round1(p.y);
    pen = true;
  }
  return d;
}

/** Closed area path under the line down to baseline y. Only the first contiguous run is filled. */
export function areaPath(points: (Pt | null)[], baseline: number): string {
  const run: Pt[] = [];
  for (const p of points) {
    if (!p) {
      if (run.length) break;
      continue;
    }
    run.push(p);
  }
  if (run.length < 2) return '';
  let d = 'M' + round1(run[0].x) + ' ' + round1(baseline);
  for (const p of run) d += 'L' + round1(p.x) + ' ' + round1(p.y);
  d += 'L' + round1(run[run.length - 1].x) + ' ' + round1(baseline) + 'Z';
  return d;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface DonutSlice { index: number; value: number; frac: number; start: number; len: number }

/** Slices as fractions of the circumference; start/len are in 0..1 of the full circle. */
export function donutSlices(values: number[]): DonutSlice[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  let acc = 0;
  return values.map((v, index) => {
    const value = Math.max(0, v);
    const frac = total > 0 ? value / total : 0;
    const s = { index, value, frac, start: acc, len: frac };
    acc += frac;
    return s;
  });
}

/** Visible length (0..len) of a slice when the whole donut is drawn to progress p (sequential draw-in). */
export function sliceDraw(slice: DonutSlice, p: number): number {
  return clamp(p - slice.start, 0, slice.len);
}

/** Top n entries by value plus an aggregated "Lainnya" bucket for the rest. */
export function topWithOther<T extends { value: number }>(items: T[], n: number, make: (rest: T[], value: number) => T): T[] {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  if (sorted.length <= n) return sorted;
  const head = sorted.slice(0, n);
  const rest = sorted.slice(n);
  const value = rest.reduce((s, x) => s + x.value, 0);
  if (value <= 0) return head;
  return [...head, make(rest, value)];
}

/** Map values to 0..steps using quantiles of the non-zero values (0 stays 0). Used by the heatmap/calendar. */
export function quantileSteps(values: number[], steps = 5): (v: number) => number {
  const pos = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!pos.length) return () => 0;
  const cuts: number[] = [];
  for (let i = 1; i < steps; i++) cuts.push(pos[Math.min(pos.length - 1, Math.floor((pos.length * i) / steps))]);
  return (v) => {
    if (!(v > 0)) return 0;
    let s = 1;
    for (const c of cuts) if (v >= c && c > pos[0]) s++;
    return Math.min(steps, s);
  };
}

/** Stagger progress: element i of n within a total draw progress p, each runs for a fraction of the timeline. */
export function staggerP(p: number, i: number, n: number, span = 0.55): number {
  if (n <= 1) return p;
  const delay = ((1 - span) * i) / (n - 1);
  return clamp((p - delay) / span, 0, 1);
}

/** Cumulative series: [1,2,3] -> [1,3,6]. */
export function cumulative(values: number[]): number[] {
  let s = 0;
  return values.map((v) => (s += v));
}

/** Index of the nearest x position (for scrubbing). */
export function nearestIndex(xs: number[], x: number): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < xs.length; i++) {
    const d = Math.abs(xs[i] - x);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/**
 * A press that ends without moving and quickly is a tap/click, not a scrub: charts pin their
 * readout for it (2026-12-12: charts were only readable on hover).
 */
export function isTap(dx: number, dy: number, dt: number, slop = 10, maxMs = 500): boolean {
  return Math.hypot(dx, dy) <= slop && dt >= 0 && dt <= maxMs;
}

/** Pinned chart point after a tap: the same point again clears it, another point moves it. */
export function togglePinned(pinned: number | null, i: number): number | null {
  return pinned === i ? null : i;
}

/** Screen-reader readout for a selected chart point: "April, Pemasukan Rp 1 jt, Pengeluaran Rp 2 jt". */
export function readoutText(title: string, parts: { name: string; value: string }[]): string {
  const body = parts.filter((p) => p.value !== '').map((p) => (p.name ? p.name + ' ' + p.value : p.value));
  return [title, ...body].filter((s) => s !== '').join(', ');
}

/** Ring stroke offset helpers. */
export function ringGeometry(size: number, stroke: number) {
  const r = (size - stroke) / 2;
  return { r, c: 2 * Math.PI * r, cx: size / 2, cy: size / 2 };
}
