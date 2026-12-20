// @ts-check
import { addMonths, monthsBetween } from "./date.js";
import { balanceBase } from "./balance.js";

/**
 * Savings-goal progress and projection. Pure ESM.
 * @typedef {{id: string, name: string, target_amount: number, target_date: string|null, account_id: string|null,
 *   initial_amount: number, achieved_at: string|null, deleted_at: string|null}} Goal
 */

/**
 * Current saved amount in IDR minor units as of date d.
 * @param {Goal} g
 * @param {{accounts: object[], txs: object[], rates: object[]}} ctx
 * @param {string} d YYYY-MM-DD
 * @returns {number}
 */
function currentAt(g, ctx, d) {
  if (g.account_id) {
    const acc = ctx.accounts.find((a) => a.id === g.account_id);
    if (!acc) return 0;
    const bb = balanceBase(acc, ctx.txs, ctx.rates, d);
    return bb === null ? 0 : Math.max(0, bb);
  }
  let s = g.initial_amount || 0;
  for (const tx of ctx.txs) {
    if (tx.deleted_at) continue;
    if (tx.goal_id === g.id && tx.date <= d) s += tx.base_amount || 0;
  }
  return s;
}

/**
 * Progress and projection for a goal.
 * @param {Goal} goal
 * @param {{accounts: object[], txs: object[], rates: object[]}} ctx
 * @param {string} today YYYY-MM-DD
 * @returns {{current: number, pct: number, rate: number, monthsToGo: number|null, projectedDate: string|null, neededPerMonth: number|null, onTrack: boolean, reached: boolean}}
 */
export function goalProgress(goal, ctx, today) {
  const current = currentAt(goal, ctx, today);
  const target = goal.target_amount;
  const pct = target > 0 ? current / target : 0;
  const reached = current >= target;

  const past = addMonths(today, -3);
  const then = currentAt(goal, ctx, past);
  const diff = current - then;
  const ageMonths = Math.max(1, monthsBetween((goal.created_at || today).slice(0, 7), today.slice(0, 7)));
  const rate = ageMonths >= 3 ? diff / 3 : diff / Math.max(1, ageMonths);

  const monthsToGo = reached ? 0 : (rate > 0 ? Math.ceil((target - current) / rate) : null);
  const projectedDate = monthsToGo === null ? null : addMonths(today, monthsToGo);
  const neededPerMonth = goal.target_date
    ? Math.max(0, Math.ceil((target - current) / Math.max(1, monthsBetween(today.slice(0, 7), goal.target_date.slice(0, 7)))))
    : null;
  const onTrack = !goal.target_date || (projectedDate !== null && projectedDate <= goal.target_date);

  return { current, pct, rate, monthsToGo, projectedDate, neededPerMonth, onTrack, reached };
}
