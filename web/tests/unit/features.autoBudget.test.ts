import { describe, expect, it } from 'vitest';
import {
  allocateGroup, autoBudgetRowOps, budgetRowId, buildAutoBudgetPlan, emptyAutoBudgetState, leafExpenseCategoriesByGroup,
  normalizeAutoBudgetState, splitIncome503020, type AutoBudgetCategory, type AutoBudgetRow, type AutoBudgetState
} from '$lib/features/v3-budget/autoBudget';

const MONTH = '2026-12';

const categories: AutoBudgetCategory[] = [
  { id: 'food', parent_id: null, kind: 'expense', budget_group: 'need' },
  { id: 'food_out', parent_id: 'food', kind: 'expense', budget_group: 'need' },
  { id: 'coffee', parent_id: 'food', kind: 'expense', budget_group: 'need' },
  { id: 'rent', parent_id: null, kind: 'expense', budget_group: 'need' },
  { id: 'fun', parent_id: null, kind: 'expense', budget_group: 'want' },
  { id: 'hobby', parent_id: 'fun', kind: 'expense', budget_group: 'want' },
  { id: 'gold', parent_id: null, kind: 'expense', budget_group: 'saving' },
  { id: 'old', parent_id: null, kind: 'expense', budget_group: 'saving', archived: 1 },
  { id: 'salary', parent_id: null, kind: 'income', budget_group: 'need' },
  { id: 'ungrouped', parent_id: null, kind: 'expense' }
];

function rowsFromPlan(nextState: AutoBudgetState, manual: AutoBudgetRow[] = []): AutoBudgetRow[] {
  const amounts = nextState.months[MONTH]?.amounts ?? {};
  const rows: AutoBudgetRow[] = Object.entries(amounts).map(([categoryId, amount]) => ({
    id: budgetRowId(categoryId, MONTH), category_id: categoryId, month: MONTH, amount
  }));
  for (const m of manual) {
    const i = rows.findIndex((r) => r.id === m.id);
    if (i >= 0) rows[i] = m;
    else rows.push(m);
  }
  return rows;
}

describe('autoBudget 50/30/20', () => {
  it('splits income into 50/30/20 rounded whole units', () => {
    expect(splitIncome503020(10_000_000)).toEqual({ need: 5_000_000, want: 3_000_000, saving: 2_000_000, income: 10_000_000 });
    expect(splitIncome503020(100)).toEqual({ need: 50, want: 30, saving: 20, income: 100 });
    expect(splitIncome503020(0)).toEqual({ need: 0, want: 0, saving: 0, income: 0 });
    expect(splitIncome503020(-5).need).toBe(0);
  });

  it('selects leaf active expense categories per budget_group only', () => {
    const groups = leafExpenseCategoriesByGroup(categories);
    expect(groups.need.map((c) => c.id)).toEqual(['food_out', 'coffee', 'rent']);
    expect(groups.want.map((c) => c.id)).toEqual(['hobby']);
    expect(groups.saving.map((c) => c.id)).toEqual(['gold']);
  });

  it('allocates a group target without losing or creating units', () => {
    const three = allocateGroup(5_000_000, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    expect(three.map((x) => x.categoryId)).toEqual(['a', 'b', 'c']);
    expect(three.reduce((s, x) => s + x.amount, 0)).toBe(5_000_000);
    expect(three[0].amount).toBe(1_666_666);
    expect(three[2].amount).toBe(1_666_668);
    expect(allocateGroup(1000, [])).toEqual([]);
    expect(allocateGroup(0, [{ id: 'a' }])[0].amount).toBe(0);
  });

  it('is a no-op for no income, custom method, or when nothing needs changing', () => {
    const state = emptyAutoBudgetState();
    const plan = buildAutoBudgetPlan({ method: 'balanced', monthKey: MONTH, income: 0, categories, budgets: [], state });
    expect(plan.skipReason).toBe('no-income');
    expect(plan.ops).toEqual([]);
    expect(plan.stateChanged).toBe(false);
    expect(plan.nextState).toEqual(state);
    const custom = buildAutoBudgetPlan({ method: 'custom', monthKey: MONTH, income: 10_000_000, categories, budgets: [], state });
    expect(custom.skipReason).toBe('custom');
    expect(custom.ops).toEqual([]);
    expect(custom.stateChanged).toBe(false);
  });

  it('no-ops when there are no grouped leaf expense categories', () => {
    const plan = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 10_000_000,
      categories: [{ id: 'ungrouped', kind: 'expense' }, { id: 'salary', kind: 'income', budget_group: 'need' }],
      budgets: [], state: null
    });
    expect(plan.skipReason).toBe('no-categories');
    expect(plan.ops).toEqual([]);
  });

  it('allocates 50/30/20 across groups and records previous auto amounts', () => {
    const plan = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 10_000_000,
      categories, budgets: [], state: emptyAutoBudgetState()
    });
    expect(plan.skipReason).toBeNull();
    expect(plan.manualOverrides).toEqual([]);
    expect(plan.ops.map((o) => o.id)).toEqual([
      budgetRowId('food_out', MONTH), budgetRowId('coffee', MONTH), budgetRowId('rent', MONTH),
      budgetRowId('hobby', MONTH), budgetRowId('gold', MONTH)
    ]);
    expect(plan.nextState.months[MONTH].amounts).toEqual({
      coffee: 1_666_666, food_out: 1_666_666, gold: 2_000_000, hobby: 3_000_000, rent: 1_666_668
    });
    expect(plan.stateChanged).toBe(true);
    expect(autoBudgetRowOps(plan.ops)[0]).toEqual({
      entity: 'budgets', id: budgetRowId('food_out', MONTH),
      data: { id: budgetRowId('food_out', MONTH), category_id: 'food_out', month: MONTH, amount: 1_666_666, carry_over: 0, start_month: null }
    });
  });

  it('preserves manual overrides and updates only auto-managed caps when income changes', () => {
    const template: AutoBudgetRow = { id: budgetRowId('hobby', '*'), category_id: 'hobby', month: '*', amount: 1_000_000 };
    const first = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 10_000_000,
      categories, budgets: [template], state: emptyAutoBudgetState()
    });
    expect(first.ops.some((o) => o.categoryId === 'hobby')).toBe(false);
    expect(first.manualOverrides).toEqual(['hobby']);
    expect(first.nextState.months[MONTH].amounts).not.toHaveProperty('hobby');

    // First auto run applied; then the user manually changes coffee's month override.
    const manualCoffee: AutoBudgetRow = { id: budgetRowId('coffee', MONTH), category_id: 'coffee', month: MONTH, amount: 777_777 };
    const budgets = rowsFromPlan(first.nextState, [manualCoffee, template]);
    const second = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 20_000_000,
      categories, budgets, state: first.nextState
    });
    expect(second.manualOverrides).toEqual(['coffee', 'hobby']);
    const byCategory = new Map(second.ops.map((o) => [o.categoryId, o]));
    expect(byCategory.get('coffee')).toBeUndefined();
    expect(byCategory.get('hobby')).toBeUndefined();
    expect(byCategory.get('food_out')?.amount).toBe(3_333_333);
    expect(byCategory.get('rent')?.amount).toBe(3_333_334);
    expect(byCategory.get('gold')?.amount).toBe(4_000_000);
    expect(second.nextState.months[MONTH].amounts).toEqual({ food_out: 3_333_333, gold: 4_000_000, rent: 3_333_334 });

    // Manual coffee row is left untouched in the stored rows (the plan never emits it).
    expect(budgets.find((r) => r.category_id === 'coffee')?.amount).toBe(777_777);
    // Third run with the same data converges: no further ops and no state change.
    const third = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 20_000_000,
      categories, budgets: rowsFromPlan(second.nextState, [manualCoffee, template]), state: second.nextState
    });
    expect(third.ops).toEqual([]);
    expect(third.stateChanged).toBe(false);
    expect(third.skipReason).toBe('noop');
  });

  it('manual re-apply overwrites manual month caps and records them as auto', () => {
    const manualCoffee: AutoBudgetRow = { id: budgetRowId('coffee', MONTH), category_id: 'coffee', month: MONTH, amount: 777_777 };
    const template: AutoBudgetRow = { id: budgetRowId('hobby', '*'), category_id: 'hobby', month: '*', amount: 1_000_000 };
    const plan = buildAutoBudgetPlan({
      method: 'balanced', monthKey: MONTH, income: 10_000_000, categories, budgets: [manualCoffee, template],
      state: emptyAutoBudgetState(), force: true
    });
    const coffee = plan.ops.find((o) => o.categoryId === 'coffee');
    expect(coffee?.kind).toBe('set');
    expect(coffee?.amount).toBe(1_666_666);
    expect(plan.ops.find((o) => o.categoryId === 'hobby')?.id).toBe(budgetRowId('hobby', MONTH));
    expect(plan.manualOverrides).toEqual([]);
    expect(plan.nextState.months[MONTH].amounts.coffee).toBe(1_666_666);
    expect(plan.nextState.months[MONTH].amounts.hobby).toBe(3_000_000);
  });

  it('cleans up auto rows that left the groups and normalises stored state', () => {
    const stale: AutoBudgetState = { version: 1, months: { [MONTH]: { amounts: { gone: 500, coffee: 100 } }, '2026-01': { amounts: { a: 1 } } } };
    const budgets: AutoBudgetRow[] = [
      { id: budgetRowId('gone', MONTH), category_id: 'gone', month: MONTH, amount: 500 },
      { id: budgetRowId('coffee', MONTH), category_id: 'coffee', month: MONTH, amount: 100 }
    ];
    const plan = buildAutoBudgetPlan({ method: 'balanced', monthKey: MONTH, income: 2_000_000, categories, budgets, state: stale });
    expect(plan.ops.some((o) => o.categoryId === 'gone' && o.kind === 'delete')).toBe(true);
    expect(plan.ops.find((o) => o.categoryId === 'coffee')?.kind).toBe('set');
    expect(plan.nextState.months[MONTH].amounts).not.toHaveProperty('gone');
    expect(normalizeAutoBudgetState(null)).toEqual({ version: 1, months: {} });
    expect(normalizeAutoBudgetState({ months: { bad: {}, [MONTH]: { amounts: { a: -1, b: 'x', c: 2.4 } } } }).months[MONTH].amounts).toEqual({ c: 2 });
  });
});
