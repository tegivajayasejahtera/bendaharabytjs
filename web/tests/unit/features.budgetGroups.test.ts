import { describe, expect, it } from 'vitest';
import { buildBudgetGroups, groupSummary } from '$lib/features/setup/budgetGroups';
import type { Category } from '$lib/api/types';

function cat(partial: Partial<Category> & { id: string }): Category {
  const { id, ...rest } = partial;
  return {
    id, ledger_id: 'L', parent_id: null, kind: 'expense', name: partial.name ?? 'Cat', icon: 'circle-ellipsis',
    colour: 'cat-0', system_key: null, sort: partial.sort ?? 0, archived: 0,
    version: 0, created_at: '', created_by: null, updated_at: '', updated_by: null, deleted_at: null,
    ...rest
  } as Category;
}

describe('buildBudgetGroups', () => {
  it('returns only top-level active expense categories with active subcategory counts', () => {
    const categories = [
      cat({ id: 'a', name: 'Makan', sort: 0 }),
      cat({ id: 'a1', parent_id: 'a', sort: 1 }),
      cat({ id: 'a2', parent_id: 'a', sort: 2 }),
      cat({ id: 'b', name: 'Pendidikan', sort: 3 }),
      cat({ id: 'c', name: 'Gaji', kind: 'income', sort: 4 }),
      cat({ id: 'd', name: 'Arsip', sort: 5, archived: 1 })
    ];
    const groups = buildBudgetGroups(categories);
    expect(groups.map((g) => g.id)).toEqual(['a', 'b']);
    expect(groups[0].subCount).toBe(2);
    expect(groups[0].children.map((c) => c.id)).toEqual(['a1', 'a2']);
    expect(groups[1].subCount).toBe(0);
  });
  it('sorts by sort order', () => {
    const categories = [cat({ id: 'z', name: 'Z', sort: 20 }), cat({ id: 'a', name: 'A', sort: 0 })];
    expect(buildBudgetGroups(categories).map((g) => g.id)).toEqual(['a', 'z']);
  });
});

describe('groupSummary', () => {
  it('shows "Belum diisi" for empty or non-positive amounts', () => {
    expect(groupSummary(null, 2)).toBe('Belum diisi - 2 subkategori sudah punya batas');
    expect(groupSummary(0, 0)).toBe('Belum diisi');
  });
  it('shows a compact amount with the configured-subcategory count', () => {
    expect(groupSummary(2500000, 2)).toBe('Rp 2,5 jt - 2 subkategori sudah punya batas');
    expect(groupSummary(2500000, 0)).toBe('Rp 2,5 jt');
  });
});
