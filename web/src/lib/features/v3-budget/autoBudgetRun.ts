// Runtime entry point for 50/30/20 auto-budgeting and BalancePanel's manual re-apply.
// Batches budget month overrides + L:auto_budget state in one repo transaction, serialised so the
// layout watcher and the button never race each other or loop.
import { repo, type RepoOp } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { currentPeriod, periodTotals } from '$lib/stores/selectors';
import { canEditLedgerSettings } from '$lib/features/v3-wealth/shared';
import {
  AUTO_BUDGET_SETTING_KEY, autoBudgetRowOps, buildAutoBudgetPlan, normalizeAutoBudgetState,
  type AutoBudgetPlan
} from './autoBudget';

export interface RunAutoBudgetOptions {
  /** Manual re-apply: overwrite month overrides for group leaves and record new auto amounts. */
  force?: boolean;
  /** Also switch budget_method to balanced (and enable groups) as the apply button does. */
  enableBalanced?: boolean;
  /** Budget cycle month key to apply (defaults to the active cycle); BalancePanel passes the viewed cycle. */
  monthKey?: string;
}

export type AutoBudgetSkip = 'not-ready' | 'readonly' | 'custom' | 'no-income' | 'no-categories' | 'noop' | 'space-changed' | 'error';

export interface RunAutoBudgetResult {
  ok: boolean;
  applied: boolean;
  plan: AutoBudgetPlan | null;
  written: number;
  skipped: AutoBudgetSkip | null;
  error?: string;
}

let chain: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

export function runAutoBudget(opts: RunAutoBudgetOptions = {}): Promise<RunAutoBudgetResult> {
  return enqueue(() => runNow(opts));
}

function result(partial: Partial<RunAutoBudgetResult> & { ok: boolean; applied: boolean }): RunAutoBudgetResult {
  return { plan: null, written: 0, skipped: null, ...partial };
}

async function runNow(opts: RunAutoBudgetOptions): Promise<RunAutoBudgetResult> {
  if (typeof window === 'undefined' || !ledger.ready || !ledger.setupDone || !session.me) {
    return result({ ok: true, applied: false, skipped: 'not-ready' });
  }
  if (!canEditLedgerSettings()) return result({ ok: true, applied: false, skipped: 'readonly' });
  const spaceAtStart = session.ledgerId;
  let method = ledger.setting<string>('budget_method') === 'balanced' ? 'balanced' : 'custom';
  const settingsOps: RepoOp[] = [];
  if (opts.enableBalanced && method !== 'balanced') {
    settingsOps.push({
      entity: 'settings', id: 'L:budget_method',
      data: { id: 'L:budget_method', member_id: null, key: 'budget_method', value: 'balanced' }
    });
    method = 'balanced';
  }
  if (opts.enableBalanced && ledger.setting<boolean>('budget_groups_enabled') !== true) {
    settingsOps.push({
      entity: 'settings', id: 'L:budget_groups_enabled',
      data: { id: 'L:budget_groups_enabled', member_id: null, key: 'budget_groups_enabled', value: true }
    });
  }
  if (method !== 'balanced' && !opts.enableBalanced) {
    return result({ ok: true, applied: false, skipped: 'custom' });
  }

  const monthKey = opts.monthKey && /^\d{4}-\d{2}$/.test(opts.monthKey) ? opts.monthKey : currentPeriod().monthKey;
  const income = periodTotals(monthKey).income;
  const state = normalizeAutoBudgetState(ledger.setting<unknown>(AUTO_BUDGET_SETTING_KEY));
  const plan = buildAutoBudgetPlan({
    method,
    monthKey,
    income,
    categories: ledger.categories,
    budgets: ledger.budgets,
    state,
    force: opts.force === true
  });

  const ops: RepoOp[] = [...settingsOps];
  if (plan.skipReason === 'custom' || plan.skipReason === 'no-income' || plan.skipReason === 'no-categories') {
    if (ops.length) {
      if (session.ledgerId !== spaceAtStart) return result({ ok: true, applied: false, plan, skipped: 'space-changed' });
      await repo.batch(ops, { audit: false });
      return result({ ok: true, applied: true, plan, written: ops.length, skipped: plan.skipReason });
    }
    return result({ ok: true, applied: false, plan, skipped: plan.skipReason });
  }
  for (const rowOp of autoBudgetRowOps(plan.ops)) ops.push(rowOp);
  if (plan.stateChanged) {
    ops.push({
      entity: 'settings', id: 'L:' + AUTO_BUDGET_SETTING_KEY,
      data: { id: 'L:' + AUTO_BUDGET_SETTING_KEY, member_id: null, key: AUTO_BUDGET_SETTING_KEY, value: plan.nextState }
    });
  }
  if (!ops.length) return result({ ok: true, applied: false, plan, skipped: plan.skipReason === 'noop' ? 'noop' : null });
  if (session.ledgerId !== spaceAtStart) return result({ ok: true, applied: false, plan, skipped: 'space-changed' });
  try {
    await repo.batch(ops, { audit: false });
    return result({ ok: true, applied: true, plan, written: ops.length, skipped: null });
  } catch (e) {
    return result({ ok: false, applied: false, plan, skipped: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}
