import { describe, expect, it } from 'vitest';
import {
  EXPORT_MODULES,
  MODULE_LABELS,
  allModulesExportUrl,
  isExportModule,
  moduleExportUrl
} from '../../src/lib/features/export/modules';

describe('export module allowlist', () => {
  it('matches the server allowlist exactly', () => {
    expect([...EXPORT_MODULES]).toEqual([
      'transactions', 'accounts', 'categories', 'budgets', 'tags', 'members', 'assets', 'investments',
      'investment-trades', 'dca', 'schedule', 'journal', 'info', 'simulations', 'settings', 'rates'
    ]);
    for (const id of EXPORT_MODULES) {
      expect(MODULE_LABELS[id].id.length).toBeGreaterThan(0);
      expect(MODULE_LABELS[id].en.length).toBeGreaterThan(0);
    }
    expect(isExportModule('rates')).toBe(true);
    expect(isExportModule('secrets')).toBe(false);
    expect(isExportModule('')).toBe(false);
  });

  it('builds per-module URLs and drops dates for non-transaction modules', () => {
    const range = { from: '2026-01-01', to: '2026-01-31' };
    expect(moduleExportUrl('csv', 'transactions', range)).toBe('/api/export.csv?module=transactions&from=2026-01-01&to=2026-01-31');
    expect(moduleExportUrl('xlsx', 'transactions', range)).toBe('/api/export.xlsx?module=transactions&from=2026-01-01&to=2026-01-31');
    expect(moduleExportUrl('csv', 'accounts', range)).toBe('/api/export.csv?module=accounts');
    expect(moduleExportUrl('xlsx', 'investment-trades', range)).toBe('/api/export.xlsx?module=investment-trades');
    expect(moduleExportUrl('xlsx', 'transactions', { from: null, to: null })).toBe('/api/export.xlsx?module=transactions');
  });

  it('builds the all-modules workbook URL with the transaction date range', () => {
    expect(allModulesExportUrl({ from: '2026-02-01', to: null })).toBe('/api/export/all.xlsx?from=2026-02-01');
    expect(allModulesExportUrl({ from: '2026-02-01', to: '2026-02-28' })).toBe('/api/export/all.xlsx?from=2026-02-01&to=2026-02-28');
    expect(allModulesExportUrl({ from: null, to: null })).toBe('/api/export/all.xlsx');
  });
});
