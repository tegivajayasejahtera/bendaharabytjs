// Pure helpers for the setup wizard's budget step (feedback C1): group top-level
// expense categories into collapsed rows and render each row's summary line.
import type { Category } from '$lib/api/types';
import { formatCompact } from '$lib/i18n/format';
import { t } from '$lib/i18n/lang.svelte';

/** An active level-2 subcategory that can carry its own cap (feedback 10). */
export interface BudgetGroupChild {
  id: string;
  name: string;
  icon: string;
  colour: string;
}

export interface BudgetGroup {
  id: string;
  name: string;
  icon: string;
  colour: string;
  subCount: number;
  /** Active level-2 subcategories in ledger order; each gets its own optional cap (feedback 10). */
  children: BudgetGroupChild[];
}

const byOrder = (a: Category, b: Category) => a.sort - b.sort || (a.created_at < b.created_at ? -1 : 1);

/** Top-level, active expense categories in ledger order, each with its active subcategories. */
export function buildBudgetGroups(categories: Category[]): BudgetGroup[] {
  return categories
    .filter((c) => c.kind === 'expense' && !c.parent_id && !c.archived)
    .sort(byOrder)
    .map((c) => {
      const children = categories
        .filter((x) => x.parent_id === c.id && !x.archived)
        .sort(byOrder)
        .map((x) => ({ id: x.id, name: x.name, icon: x.icon, colour: x.colour }));
      return {
        id: c.id,
        name: c.name,
        icon: c.icon,
        colour: c.colour,
        subCount: children.length,
        children
      };
    });
}

/** Group header with the number of subcategories that have their own cap (feedback 10, 2026-12-12):
 *  "Belum diisi", "Rp 2,5 jt", or "Rp 2,5 jt - 2 sub diatur". */
export function groupSummary(amount: number | null, configured: number): string {
  const body = amount === null || amount <= 0 ? t('Belum diisi', 'Not set') : formatCompact(amount);
  return configured > 0 ? body + ' - ' + t(configured + ' subkategori sudah punya batas', configured + ' sub-caps set') : body;
}
