// Pure 50/30/20 auto-budget planner for the balanced budget method.
// - Cycle income is split 50/30/20 and distributed across the leaf active expense categories of each group.
// - Only leaf categories are auto-budgeted so a parent + child cap never double counts in budgetMonth's roll-up.
// - Manual edits are preserved: the L:auto_budget setting records the previous auto amount per category/month;
//   a category is auto-created only when it has no effective budget for the cycle, or auto-updated only while
//   its month override still equals the recorded auto amount.
import { split503020 } from '$domain/v3-finance.js';

export const BUDGET_GROUPS = ['need', 'want', 'saving'] as const;
export type BudgetGroupKey = (typeof BUDGET_GROUPS)[number];

export interface AutoBudgetCategory {
  id: string;
  parent_id?: string | null;
  kind: string;
  budget_group?: string | null;
  archived?: number | boolean | null;
  deleted_at?: string | null;
}

export interface AutoBudgetRow {
  id: string;
  category_id: string;
  /** 'YYYY-MM' month override or '*' template. */
  month: string;
  amount: number;
  carry_over?: number;
  start_month?: string | null;
  deleted_at?: string | null;
}

export interface AutoBudgetMonthState {
  /** Previous auto-applied amount per category id for this cycle month. */
  amounts: Record<string, number>;
}

export interface AutoBudgetState {
  version: 1;
  months: Record<string, AutoBudgetMonthState>;
}

export interface AutoBudgetAllocation {
  categoryId: string;
  amount: number;
}

export interface AutoBudgetOp {
  kind: 'set' | 'delete';
  id: string;
  categoryId: string;
  month: string;
  amount: number;
}

export interface AutoBudgetPlan {
  ops: AutoBudgetOp[];
  nextState: AutoBudgetState;
  stateChanged: boolean;
  /** Leaf categories that have a manual month/template budget for the cycle and were left untouched. */
  manualOverrides: string[];
  allocation: Record<BudgetGroupKey, AutoBudgetAllocation[]>;
  targets: { need: number; want: number; saving: number; income: number } | null;
  skipReason: null | 'custom' | 'no-income' | 'no-categories' | 'noop';
}

export interface AutoBudgetInput {
  method: string | null | undefined;
  /** Cycle start month key, e.g. currentPeriod().monthKey. */
  monthKey: string;
  /** Income recorded inside this payday cycle. */
  income: number;
  categories: AutoBudgetCategory[];
  budgets: AutoBudgetRow[];
  state?: AutoBudgetState | null;
  /** Manual re-apply: overwrite month overrides for the cycle and record the new auto amounts. */
  force?: boolean;
}

export const AUTO_BUDGET_SETTING_KEY = 'auto_budget';
const AUTO_BUDGET_VERSION = 1;
const MAX_MONTHS = 6;

export function emptyAutoBudgetState(): AutoBudgetState {
  return { version: AUTO_BUDGET_VERSION, months: {} };
}

export function splitIncome503020(income: number): { need: number; want: number; saving: number; income: number } {
  return split503020(income) as { need: number; want: number; saving: number; income: number };
}

function sortedAmounts(source: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of Object.keys(source).sort()) out[key] = source[key];
  return out;
}

/** Validate/normalise the stored L:auto_budget value (bounded to the newest 60 months). */
export function normalizeAutoBudgetState(raw: unknown): AutoBudgetState {
  const out = emptyAutoBudgetState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;
  const monthsRaw = obj.months;
  if (!monthsRaw || typeof monthsRaw !== 'object' || Array.isArray(monthsRaw)) return out;
  const keys = Object.keys(monthsRaw as Record<string, unknown>).filter((k) => /^\d{4}-\d{2}$/.test(k)).sort().slice(-60);
  for (const mk of keys) {
    const mv = (monthsRaw as Record<string, unknown>)[mk];
    if (!mv || typeof mv !== 'object' || Array.isArray(mv)) continue;
    const amountsRaw = (mv as Record<string, unknown>).amounts;
    if (!amountsRaw || typeof amountsRaw !== 'object' || Array.isArray(amountsRaw)) continue;
    const amounts: Record<string, number> = {};
    for (const [cid, av] of Object.entries(amountsRaw as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).slice(0, 500)) {
      const n = typeof av === 'number' ? av : Number(av);
      if (typeof cid === 'string' && cid && Number.isFinite(n) && n >= 0) amounts[cid] = Math.round(n);
    }
    out.months[mk] = { amounts };
  }
  return out;
}

/**
 * Active leaf expense categories grouped by budget_group. Leaf = no active expense child
 * (level-1 without children, or level-2 with no children). Categories without a valid
 * budget_group are never auto-budgeted, matching budgetGroups()'s classification.
 */
export function leafExpenseCategoriesByGroup(categories: AutoBudgetCategory[]): Record<BudgetGroupKey, AutoBudgetCategory[]> {
  const active = categories.filter((c) => !c.deleted_at && !c.archived && c.kind === 'expense');
  const activeIds = new Set(active.map((c) => c.id));
  const parentIds = new Set<string>();
  for (const c of active) {
    if (c.parent_id && activeIds.has(c.parent_id)) parentIds.add(c.parent_id);
  }
  const out: Record<BudgetGroupKey, AutoBudgetCategory[]> = { need: [], want: [], saving: [] };
  for (const c of active) {
    if (parentIds.has(c.id)) continue;
    const g = c.budget_group;
    if (g === 'need' || g === 'want' || g === 'saving') out[g].push(c);
  }
  return out;
}

/** Split a group target into whole-rupiah amounts (last category takes the rounding remainder). */
export function allocateGroup(target: number, cats: { id: string }[]): AutoBudgetAllocation[] {
  if (!cats.length) return [];
  const total = Math.max(0, Math.round(Number(target) || 0));
  const each = Math.floor(total / cats.length);
  return cats.map((c, i) => ({
    categoryId: c.id,
    amount: i === cats.length - 1 ? total - each * (cats.length - 1) : each
  }));
}

export function budgetRowId(categoryId: string, month: string): string {
  return 'bud:' + categoryId + ':' + month;
}

function isLive(row: AutoBudgetRow): boolean {
  return !row.deleted_at;
}

function monthRowFor(budgets: AutoBudgetRow[], categoryId: string, monthKey: string): AutoBudgetRow | null {
  return budgets.find((b) => isLive(b) && b.category_id === categoryId && b.month === monthKey) ?? null;
}

function effectiveBudget(budgets: AutoBudgetRow[], categoryId: string, monthKey: string): { source: 'month' | 'template' | 'none'; amount: number | null; monthRow: AutoBudgetRow | null } {
  const monthRow = monthRowFor(budgets, categoryId, monthKey);
  if (monthRow) return { source: 'month', amount: Number(monthRow.amount), monthRow };
  const tpl = budgets.find((b) => isLive(b) && b.category_id === categoryId && b.month === '*' && (!b.start_month || b.start_month <= monthKey)) ?? null;
  if (tpl) return { source: 'template', amount: Number(tpl.amount), monthRow: null };
  return { source: 'none', amount: null, monthRow: null };
}

/** Build the auto-budget plan for one cycle month without touching any store. */
export function buildAutoBudgetPlan(input: AutoBudgetInput): AutoBudgetPlan {
  const state = normalizeAutoBudgetState(input.state);
  const targets = splitIncome503020(Number(input.income) || 0);
  const base = {
    ops: [] as AutoBudgetOp[],
    nextState: state,
    stateChanged: false,
    manualOverrides: [] as string[],
    allocation: { need: [], want: [], saving: [] } as Record<BudgetGroupKey, AutoBudgetAllocation[]>
  };
  if (input.method !== 'balanced') return { ...base, targets: null, skipReason: 'custom' };
  const income = Number(input.income);
  if (!Number.isFinite(income) || income <= 0) return { ...base, targets: null, skipReason: 'no-income' };

  const byGroup = leafExpenseCategoriesByGroup(input.categories);
  const leafCount = BUDGET_GROUPS.reduce((n, g) => n + byGroup[g].length, 0);
  if (!leafCount) return { ...base, targets, skipReason: 'no-categories' };

  const allocation: Record<BudgetGroupKey, AutoBudgetAllocation[]> = {
    need: allocateGroup(targets.need, byGroup.need),
    want: allocateGroup(targets.want, byGroup.want),
    saving: allocateGroup(targets.saving, byGroup.saving)
  };
  const monthKey = input.monthKey;
  const force = input.force === true;
  const prevAmounts = state.months[monthKey]?.amounts ?? {};
  const budgets = input.budgets;
  const ops: AutoBudgetOp[] = [];
  const manualOverrides: string[] = [];
  const nextAmounts = new Map<string, number>();
  const allocationIds = new Set<string>();

  for (const group of BUDGET_GROUPS) {
    for (const entry of allocation[group]) {
      const categoryId = entry.categoryId;
      const target = Math.max(0, Math.round(Number(entry.amount) || 0));
      allocationIds.add(categoryId);
      const eff = effectiveBudget(budgets, categoryId, monthKey);
      const monthRow = eff.monthRow;
      const monthAmount = monthRow ? Number(monthRow.amount) : null;
      const prev = prevAmounts[categoryId];
      let autoManaged: boolean;
      if (force) autoManaged = true;
      else if (monthRow) autoManaged = prev !== undefined && monthAmount === prev;
      else if (eff.source === 'none') autoManaged = true;
      else autoManaged = false; // template exists: a manual global cap is preserved

      if (!autoManaged) {
        if (eff.source !== 'none') manualOverrides.push(categoryId);
        continue;
      }
      if (target > 0) {
        nextAmounts.set(categoryId, target);
        if (monthRow) {
          if (monthAmount !== target) ops.push({ kind: 'set', id: monthRow.id, categoryId, month: monthKey, amount: target });
        } else {
          ops.push({ kind: 'set', id: budgetRowId(categoryId, monthKey), categoryId, month: monthKey, amount: target });
        }
      } else if (monthRow && (force || monthAmount === prev)) {
        ops.push({ kind: 'delete', id: monthRow.id, categoryId, month: monthKey, amount: 0 });
      }
    }
  }

  // Cleanup auto-created overrides for categories that left the groups (archived, regrouped, or zeroed).
  for (const cid of Object.keys(prevAmounts)) {
    if (allocationIds.has(cid)) continue;
    const prevAmount = prevAmounts[cid];
    const monthRow = monthRowFor(budgets, cid, monthKey);
    if (monthRow && Number(monthRow.amount) === prevAmount) {
      ops.push({ kind: 'delete', id: monthRow.id, categoryId: cid, month: monthKey, amount: 0 });
    }
  }

  const nextMonthsRaw: Record<string, AutoBudgetMonthState> = { ...state.months };
  if (nextAmounts.size > 0) {
    const amounts: Record<string, number> = {};
    for (const key of [...nextAmounts.keys()].sort()) amounts[key] = nextAmounts.get(key) as number;
    nextMonthsRaw[monthKey] = { amounts: sortedAmounts(amounts) };
  } else {
    delete nextMonthsRaw[monthKey];
  }
  const months: Record<string, AutoBudgetMonthState> = {};
  for (const key of Object.keys(nextMonthsRaw).sort().slice(-MAX_MONTHS)) {
    months[key] = { amounts: sortedAmounts(nextMonthsRaw[key].amounts) };
  }
  const nextState: AutoBudgetState = { version: AUTO_BUDGET_VERSION, months };
  const stateChanged = JSON.stringify(nextState) !== JSON.stringify(state);
  return {
    ops,
    nextState,
    stateChanged,
    manualOverrides,
    allocation,
    targets,
    skipReason: ops.length === 0 && !stateChanged ? 'noop' : null
  };
}

export interface AutoBudgetRepoOp {
  entity: 'budgets';
  id: string;
  data?: Record<string, unknown>;
  delete?: boolean;
}

/** Convert plan ops into repo batch operations (month overrides only; templates are never touched). */
export function autoBudgetRowOps(ops: AutoBudgetOp[]): AutoBudgetRepoOp[] {
  return ops.map((op) => {
    if (op.kind === 'delete') return { entity: 'budgets' as const, id: op.id, delete: true };
    return {
      entity: 'budgets' as const,
      id: op.id,
      data: { id: op.id, category_id: op.categoryId, month: op.month, amount: op.amount, carry_over: 0, start_month: null }
    };
  });
}
