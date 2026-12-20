// Goal chart series (pure; unit-tested): monthly actual values plus a dashed projection to the target.
import { addMonths } from '$domain/date.js';

export interface ProjectionInput {
  today: string;
  startMonth: string;
  /** current saved amount at the end of a given month (or today for the current month) */
  valueAt: (month: string) => number;
  rate: number | null;
  target: number;
  targetDate: string | null;
  projectedDate: string | null;
}
export interface ProjectionOut { months: string[]; actual: (number | null)[]; projection: (number | null)[] }

const ym = (d: string) => d.slice(0, 7);
function monthsFrom(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
}

export function buildProjection(i: ProjectionInput): ProjectionOut {
  const cur = ym(i.today);
  const horizonEnd = [i.targetDate, i.projectedDate].filter(Boolean).map((d) => ym(d as string)).sort().pop() ?? cur;
  let first = i.startMonth > cur ? cur : i.startMonth;
  if (monthsFrom(first, cur) > 11) first = ym(addMonths(cur + '-01', -11));
  let last = horizonEnd < cur ? cur : horizonEnd;
  if (monthsFrom(cur, last) > 24) last = ym(addMonths(cur + '-01', 24));
  const months: string[] = [];
  for (let m = first; m <= last; m = ym(addMonths(m + '-01', 1))) months.push(m);
  while (months.length < 6) months.push(ym(addMonths(months[months.length - 1] + '-01', 1)));
  const ci = months.indexOf(cur);
  const nowVal = i.valueAt(cur);
  const actual = months.map((m) => (m <= cur ? i.valueAt(m) : null));
  const projection = months.map((m, idx) => {
    if (idx < ci) return null;
    if (idx === ci) return nowVal;
    if (!i.rate || i.rate <= 0) return null;
    return Math.min(i.target, nowVal + i.rate * (idx - ci));
  });
  return { months, actual, projection };
}
