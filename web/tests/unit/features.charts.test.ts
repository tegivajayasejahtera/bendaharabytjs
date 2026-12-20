import { describe, it, expect } from 'vitest';
import { niceMax, niceTicks, niceAxis, donutSlices, sliceDraw, topWithOther, quantileSteps, linePath, areaPath, staggerP, axisLabel, linearScale, nearestIndex, cumulative, clamp, isTap, togglePinned, readoutText } from '../../src/lib/charts/scale';
import { dailyExpense, dailyIncome, dailyNet, cumulativeUpTo, monthsEndingAt, percentDiff, average, expenseByTopCategory, datesInRange } from '../../src/lib/features/stats/series';
import { buildProjection } from '../../src/lib/features/goals/projection';

describe('chart scales', () => {
  it('rounds axis maxima up to nice values', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(1200)).toBe(2000);
    expect(niceMax(4213500)).toBe(5000000);
    expect(niceMax(2300000)).toBe(2500000);
  });
  it('builds evenly spaced ticks starting at 0', () => {
    expect(niceTicks(4213500, 4)).toEqual([0, 1250000, 2500000, 3750000, 5000000]);
  });
  it('keeps 0 on the axis when the series crosses zero', () => {
    const a = niceAxis(-200000, 500000, 4);
    expect(a.lo).toBeLessThanOrEqual(-200000);
    expect(a.ticks).toContain(0);
    expect(a.ticks[a.ticks.length - 1]).toBeGreaterThanOrEqual(500000);
    for (let i = 1; i < a.ticks.length; i++) expect(a.ticks[i]).toBeGreaterThan(a.ticks[i - 1]);
    const b = niceAxis(-1000000, 0, 4);
    expect(b.ticks).toContain(0);
    expect(b.ticks[b.ticks.length - 1]).toBeGreaterThanOrEqual(0);
  });
  it('maps a linear domain to a range and handles a flat domain', () => {
    const s = linearScale(0, 100, 200, 0);
    expect(s(0)).toBe(200);
    expect(s(50)).toBe(100);
    expect(linearScale(5, 5, 0, 10)(5)).toBe(5);
    expect(clamp(5, 0, 3)).toBe(3);
  });
  it('formats axis labels in Indonesian compact form', () => {
    expect(axisLabel(0)).toBe('0');
    expect(axisLabel(1500)).toBe('1,5 rb');
    expect(axisLabel(2000000)).toBe('2 jt');
    expect(axisLabel(1250000000)).toBe('1,3 M');
  });
  it('draws donut slices sequentially', () => {
    const s = donutSlices([50, 30, 20]);
    expect(s.map((x) => x.frac)).toEqual([0.5, 0.3, 0.2]);
    expect(s[1].start).toBeCloseTo(0.5);
    expect(sliceDraw(s[0], 0.25)).toBeCloseTo(0.25);
    expect(sliceDraw(s[1], 0.25)).toBe(0);
    expect(sliceDraw(s[1], 0.6)).toBeCloseTo(0.1);
    expect(sliceDraw(s[2], 1)).toBeCloseTo(0.2);
    expect(donutSlices([0, 0]).every((x) => x.frac === 0)).toBe(true);
  });
  it('keeps the top n and groups the rest as Lainnya', () => {
    const items = [1, 9, 5, 3, 7].map((value) => ({ value, label: 'x' + value }));
    const r = topWithOther(items, 3, (_r, value) => ({ value, label: 'Lainnya' }));
    expect(r.map((x) => x.value)).toEqual([9, 7, 5, 4]);
    expect(r[3].label).toBe('Lainnya');
    expect(topWithOther(items, 6, (_r, v) => ({ value: v, label: 'L' }))).toHaveLength(5);
  });
  it('assigns quantile steps with zero staying zero', () => {
    const step = quantileSteps([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 5);
    expect(step(0)).toBe(0);
    expect(step(10)).toBe(1);
    expect(step(100)).toBe(5);
    expect(quantileSteps([0, 0])(5)).toBe(0);
  });
  it('builds paths with gaps and closed areas', () => {
    expect(linePath([{ x: 0, y: 1 }, { x: 10, y: 2 }, null, { x: 20, y: 3 }])).toBe('M0 1L10 2M20 3');
    expect(areaPath([{ x: 0, y: 5 }, { x: 10, y: 3 }], 10)).toBe('M0 10L0 5L10 3L10 10Z');
    expect(areaPath([{ x: 0, y: 5 }], 10)).toBe('');
  });
  it('staggers progress per element', () => {
    expect(staggerP(0, 0, 5)).toBe(0);
    expect(staggerP(1, 4, 5)).toBe(1);
    expect(staggerP(0.5, 4, 5)).toBeLessThan(staggerP(0.5, 0, 5));
  });
  it('finds the nearest index and cumulates', () => {
    expect(nearestIndex([0, 10, 20], 14)).toBe(1);
    expect(cumulative([1, 2, 3])).toEqual([1, 3, 6]);
  });
  it('separates a tap from a scrub and toggles the pinned point', () => {
    expect(isTap(-3, 4, 90)).toBe(true);
    expect(isTap(0, 24, 120)).toBe(false);
    expect(isTap(2, 2, 900)).toBe(false);
    expect(isTap(0, 0, -1)).toBe(false);
    expect(togglePinned(null, 2)).toBe(2);
    expect(togglePinned(2, 2)).toBeNull();
    expect(togglePinned(2, 5)).toBe(5);
  });
  it('builds one readout sentence for the aria-live region', () => {
    expect(
      readoutText('1 Desember 2026', [
        { name: 'Arus kas', value: '+Rp 1,2 jt' },
        { name: 'Bulan lalu', value: '+Rp 300 rb' }
      ])
    ).toBe('1 Desember 2026, Arus kas +Rp 1,2 jt, Bulan lalu +Rp 300 rb');
    expect(readoutText('', [{ name: '', value: 'Rp 5.000' }])).toBe('Rp 5.000');
    expect(readoutText('Maret', [{ name: 'Pemasukan', value: '' }])).toBe('Maret');
    expect(readoutText('', [])).toBe('');
  });
});

describe('stats series', () => {
  const txs = [
    { date: '2026-12-01', kind: 'expense', base_amount: 100, category_id: 'a' },
    { date: '2026-12-01', kind: 'expense', base_amount: 50, category_id: 'a1' },
    { date: '2026-12-03', kind: 'expense', base_amount: 25, category_id: 'b' },
    { date: '2026-12-03', kind: 'income', base_amount: 999, category_id: 'i' },
    { date: '2026-11-30', kind: 'expense', base_amount: 7, category_id: 'a' }
  ];
  it('sums expense per day only for the month', () => {
    const d = dailyExpense(txs, '2026-12');
    expect(d).toHaveLength(31);
    expect(d[0]).toBe(150);
    expect(d[2]).toBe(25);
    expect(d.reduce((s, v) => s + v, 0)).toBe(175);
  });
  it('nets income minus expense per day (net cashflow can go negative)', () => {
    expect(dailyIncome(txs, '2026-12')[0]).toBe(0);
    expect(dailyIncome(txs, '2026-12')[2]).toBe(999);
    const n = dailyNet(txs, '2026-12');
    expect(n[0]).toBe(-150);
    expect(n[2]).toBe(974);
    expect(n.reduce((s, v) => s + v, 0)).toBe(824);
    expect(cumulativeUpTo(dailyNet([{ date: '2026-12-02', kind: 'expense', base_amount: 500 }], '2026-12'), 3).slice(0, 3)).toEqual([0, -500, -500]);
  });
  it('stops the cumulative line at today', () => {
    const c = cumulativeUpTo(dailyExpense(txs, '2026-12'), 3);
    expect(c.slice(0, 4)).toEqual([150, 150, 175, null]);
  });
  it('lists 12 months ending at the selected one across a year boundary', () => {
    const m = monthsEndingAt('2026-02', 12);
    expect(m).toHaveLength(12);
    expect(m[0]).toBe('2025-03');
    expect(m[11]).toBe('2026-02');
  });
  it('computes percent differences', () => {
    expect(percentDiff(88, 100)).toBe(-12);
    expect(percentDiff(10, 0)).toBeNull();
    expect(average([2, 4])).toBe(3);
    expect(average([])).toBe(0);
  });
  it('rolls subcategories into their parent', () => {
    const m = expenseByTopCategory(txs, (id) => (id === 'a1' ? 'a' : null));
    expect(m.get('a')).toBe(157);
    expect(m.get('b')).toBe(25);
  });
});

describe('goal projection series', () => {
  it('draws actual up to now and projects to the target at the saving rate', () => {
    const vals: Record<string, number> = { '2026-10': 2000000, '2026-11': 3000000, '2026-12': 4000000 };
    const r = buildProjection({
      today: '2026-12-10', startMonth: '2026-10', valueAt: (m) => vals[m] ?? 0, rate: 1000000, target: 10000000, targetDate: null, projectedDate: '2027-06-10'
    });
    expect(r.months[0]).toBe('2026-10');
    expect(r.months).toContain('2027-06');
    const i = r.months.indexOf('2026-12');
    expect(r.actual[i]).toBe(4000000);
    expect(r.actual[i + 1]).toBeNull();
    expect(r.projection[i]).toBe(4000000);
    expect(r.projection[i + 1]).toBe(5000000);
    expect(r.projection[r.months.indexOf('2027-06')]).toBe(10000000);
    expect(r.projection[0]).toBeNull();
  });
  it('caps the projection at the target and handles no rate', () => {
    const r = buildProjection({ today: '2026-12-10', startMonth: '2026-12', valueAt: () => 9500000, rate: 1000000, target: 10000000, targetDate: '2027-03-01', projectedDate: '2027-01-10' });
    expect(Math.max(...(r.projection.filter((x) => x != null) as number[]))).toBe(10000000);
    const none = buildProjection({ today: '2026-12-10', startMonth: '2026-12', valueAt: () => 0, rate: null, target: 10, targetDate: null, projectedDate: null });
    expect(none.projection.filter((x) => x != null)).toHaveLength(1);
    expect(none.months.length).toBeGreaterThanOrEqual(6);
  });
});
describe('payday report helpers', () => {
  it('builds inclusive date ranges across month boundaries', () => {
    expect(datesInRange('2026-11-25', '2026-12-24')).toHaveLength(30);
    expect(datesInRange('2026-11-25', '2026-12-24')[0]).toBe('2026-11-25');
    expect(datesInRange('2026-11-25', '2026-12-24').at(-1)).toBe('2026-12-24');
    expect(datesInRange('2026-02-25', '2026-03-24')).toHaveLength(28);
  });
  it('returns no dates for invalid or reversed ranges', () => {
    expect(datesInRange('2026-12-24', '2026-11-25')).toEqual([]);
    expect(datesInRange('x', '2026-11-25')).toEqual([]);
    expect(datesInRange('2026-11-25', '')).toEqual([]);
  });
});
