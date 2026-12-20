// @ts-check
import { prevMonth } from "./date.js";

/**
 * Budget computation over level-1 expense categories, with optional caps on their
 * level-2 subcategories (feedback 10, 2026-12-12).
 *
 * A level-1 row is a roll-up: its cap is the category's own cap plus the caps of its
 * subcategories (`effective = own_effective + children_effective`), and that combined cap
 * alone drives `available`/`remaining`/`pct`/`status` and the totals. `spent` already
 * includes the subcategories' spending, and carry-over stays on the category's own
 * template, so a subcategory cap is never counted twice.
 *
 * A level-2 row is listed under its parent (item.children) only when it has its own cap,
 * and it is never added to the totals.
 * @typedef {{id: string, category_id: string, month: string, amount: number, carry_over: number, start_month: string|null, deleted_at: string|null}} Budget
 * @typedef {{id: string, parent_id: string|null, name: string, deleted_at: string|null}} Category
 * @typedef {{category_id: string, base_amount: number, date: string, kind: string, deleted_at: string|null}} Tx
 * @typedef {{category_id: string, effective: number, spent: number, remaining: number, pct: number, status: "ok"|"warn"|"over"}} ChildRow
 */

const isLive = (r) => !r.deleted_at;

/**
 * Effective budget for a category in a month, or null when unbudgeted.
 */
function effective(budgets, categoryId, M) {
  const monthRow = budgets.find((b) => isLive(b) && b.category_id === categoryId && b.month === M);
  if (monthRow) return monthRow.amount;
  const tpl = budgets.find((b) => isLive(b) && b.category_id === categoryId && b.month === "*");
  if (tpl && tpl.start_month && tpl.start_month <= M) return tpl.amount;
  return null;
}

function template(budgets, categoryId) {
  return budgets.find((b) => isLive(b) && b.category_id === categoryId && b.month === "*") || null;
}

/**
 * Compute per-category budget status for a month.
 * @param {{budgets: Budget[], categories: Category[], txs: Tx[]}} ctx
 * @param {string} month YYYY-MM
 * @param {number} [alertPct] warn threshold percent (default 80)
 * @returns {{items: {category_id: string, effective: number|null, own_effective: number|null, children_effective: number, carry: number, available: number|null, spent: number, remaining: number|null, pct: number, status: "ok"|"warn"|"over"|"none", children: ChildRow[]}[], totals: {available: number, spent: number, remaining: number}}}
 */
export function budgetMonth(ctx, month, alertPct) {
  const pct = alertPct === undefined ? 80 : alertPct;
  const { budgets, categories, txs } = ctx;
  // Only level-1 expense categories.
  const cats = categories.filter((c) => isLive(c) && !c.parent_id && (!c.kind || c.kind === "expense"));
  // Map parent -> child ids for spending rollup and the nested child rows.
  const childOf = new Map();
  for (const c of categories) {
    if (isLive(c) && c.parent_id) {
      if (!childOf.has(c.parent_id)) childOf.set(c.parent_id, []);
      childOf.get(c.parent_id).push(c.id);
    }
  }

  function spentFor(categoryId, M) {
    const ids = new Set([categoryId, ...(childOf.get(categoryId) || [])]);
    let s = 0;
    for (const tx of txs) {
      if (!isLive(tx)) continue;
      if (tx.kind !== "expense") continue;
      if (tx.date.slice(0, 7) !== M) continue;
      if (tx.category_id && ids.has(tx.category_id)) s += tx.base_amount || 0;
    }
    return s;
  }

  function carryFor(categoryId, M, depth = 0) {
    if (depth >= 12) return 0; // recursion limited to 12 months back (SPEC §4.5)
    const tpl = template(budgets, categoryId);
    if (!tpl || !tpl.carry_over) return 0;
    if (tpl.start_month && M === tpl.start_month) return 0;
    const pm = prevMonth(M);
    const effPrev = effective(budgets, categoryId, pm);
    if (effPrev === null) return 0;
    const availPrev = effPrev + carryFor(categoryId, pm, depth + 1);
    const spentPrev = spentFor(categoryId, pm);
    return availPrev - spentPrev;
  }

  /**
   * Cap + (optional) carry-over + spending for one category's own cap in a month.
   * @param {string} categoryId @param {string} M @param {boolean} withCarry
   * @returns {{category_id: string, effective: number|null, carry: number, available: number|null, spent: number, remaining: number|null, pct: number, status: "ok"|"warn"|"over"|"none"}}
   */
  function rowFor(categoryId, M, withCarry) {
    const eff = effective(budgets, categoryId, M);
    const spent = spentFor(categoryId, M);
    if (eff === null) return { category_id: categoryId, effective: null, carry: 0, available: null, spent, remaining: null, pct: 0, status: /** @type {"none"} */ ("none") };
    const carry = withCarry ? carryFor(categoryId, M) : 0;
    const available = eff + carry;
    const p = available > 0 ? spent / available : (spent > 0 ? Infinity : 0);
    /** @type {"ok"|"warn"|"over"} */
    const status = p < pct / 100 ? "ok" : p <= 1 ? "warn" : "over";
    return { category_id: categoryId, effective: eff, carry, available, spent, remaining: available - spent, pct: p, status };
  }

  const items = [];
  let totAvail = 0, totSpent = 0;
  for (const c of cats) {
    // Subcategories only appear when they carry their own cap (no carry-over for them).
    const children = (childOf.get(c.id) || [])
      .map((cid) => rowFor(cid, month, false))
      .filter((r) => r.effective !== null)
      .map((r) => ({ category_id: r.category_id, effective: /** @type {number} */ (r.effective), spent: r.spent, remaining: /** @type {number} */ (r.remaining), pct: r.pct, status: /** @type {"ok"|"warn"|"over"} */ (r.status) }));
    const own = rowFor(c.id, month, true);
    const ownEffective = own.effective;
    const childrenEffective = children.reduce((s, ch) => s + ch.effective, 0);
    // Roll-up: the category cap covers its own cap plus every subcategory cap (feedback 10).
    // No cap anywhere -> still unbudgeted; a child-only cap lights the category up as "over".
    const eff = ownEffective !== null ? ownEffective + childrenEffective : childrenEffective > 0 ? childrenEffective : null;
    if (eff === null) {
      items.push({ ...own, effective: null, own_effective: null, children_effective: childrenEffective, children });
      continue;
    }
    // Carry-over belongs to the category's own template, never to a subcategory cap.
    const carry = ownEffective === null ? 0 : own.carry;
    const available = eff + carry;
    const p = available > 0 ? own.spent / available : (own.spent > 0 ? Infinity : 0);
    /** @type {"ok"|"warn"|"over"} */
    const status = p < pct / 100 ? "ok" : p <= 1 ? "warn" : "over";
    items.push({ category_id: c.id, effective: eff, own_effective: ownEffective, children_effective: childrenEffective, carry, available, spent: own.spent, remaining: available - own.spent, pct: p, status, children });
    totAvail += available;
    totSpent += own.spent;
  }
  const totals = { available: totAvail, spent: totSpent, remaining: totAvail - totSpent };
  return { items, totals };
}
