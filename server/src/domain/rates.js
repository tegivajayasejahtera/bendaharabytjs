// @ts-check
/**
 * Currency rate lookup. Pure ESM, no Node/DOM APIs.
 */

/**
 * Find the rate (IDR per 1 major unit) for a code as of a date.
 * Precedence: exact (date, code) manual/auto -> latest row with date <= d
 * -> earliest known row -> null. IDR is always 1.
 * @param {{code: string, date: string, rate: number, source?: string}[]} rates
 * @param {string} code
 * @param {string} date YYYY-MM-DD
 * @returns {number | null}
 */
export function rateAt(rates, code, date) {
  if (code === "IDR") return 1;
  const rows = rates.filter((r) => r.code === code);
  if (rows.length === 0) return null;
  const byDate = new Map();
  for (const r of rows) byDate.set(r.date, r);
  // Exact date wins (manual preferred over auto on the same date).
  const exact = byDate.get(date);
  if (exact) return exact.rate;
  // Latest date <= d.
  let best = null;
  for (const r of rows) {
    if (r.date <= date && (best === null || r.date > best.date)) best = r;
  }
  if (best) return best.rate;
  // Earliest known.
  let earliest = null;
  for (const r of rows) {
    if (earliest === null || r.date < earliest.date) earliest = r;
  }
  return earliest ? earliest.rate : null;
}
