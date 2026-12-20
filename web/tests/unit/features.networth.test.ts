import { describe, expect, it } from 'vitest';
import { combineNetWorth, combinedWealthAssets, fixedAssetFamilyValueAt, fixedFamilyValueAt, type FixedAssetLike } from '$lib/features/networth/combine';

const property: FixedAssetLike = {
  purchase_value: 12_000_000,
  purchase_date: '2026-01-01',
  current_value: null,
  depreciation_method: 'none',
  depreciation_rate: 0,
  useful_life_months: null,
  ownership_share: 50
};

describe('net worth combination with fixed assets and investments', () => {
  it('values fixed assets by family share and supports month-end depreciation history', () => {
    expect(fixedAssetFamilyValueAt(property, '2026-11-30')).toBe(6_000_000);
    const straight: FixedAssetLike = {
      purchase_value: 12_000_000, purchase_date: '2026-01-01', current_value: null,
      depreciation_method: 'straight_line', depreciation_rate: 0, useful_life_months: 12, ownership_share: 100
    };
    expect(fixedAssetFamilyValueAt(straight, '2026-01-01')).toBe(12_000_000);
    expect(fixedAssetFamilyValueAt(straight, '2027-01-01')).toBe(0);
    expect(fixedFamilyValueAt([property, straight], '2026-01-01')).toBe(18_000_000);
  });

  it('uses exact summary totals for the latest point and estimates earlier months', () => {
    const accounts = [
      { date: '2026-11-30', assets: 100, liabilities: 20, net: 80 },
      { date: '2026-12-19', assets: 150, liabilities: 30, net: 120 }
    ];
    const points = combineNetWorth(accounts, {
      fixedFamilyTotal: 6_000_000,
      investmentMarketTotal: 400,
      fixedAssets: [property],
      fixedAvailable: true,
      investmentAvailable: true
    });
    expect(points).toHaveLength(2);
    expect(points[1]).toMatchObject({
      date: '2026-12-19', accountsAssets: 150, fixed: 6_000_000, investments: 400,
      assets: 6_000_550, liabilities: 30, net: 6_000_520, estimated: false
    });
    expect(points[0]).toMatchObject({
      date: '2026-11-30', accountsAssets: 100, fixed: 6_000_000, investments: 400,
      assets: 6_000_500, liabilities: 20, net: 6_000_480, estimated: true
    });
  });

  it('never adds unavailable wealth sources or flags an estimate when none are present', () => {
    const accounts = [{ date: '2026-12-19', assets: 150, liabilities: 30, net: 120 }];
    const points = combineNetWorth(accounts, {
      fixedFamilyTotal: 6_000_000, investmentMarketTotal: 400, fixedAssets: [property],
      fixedAvailable: false, investmentAvailable: false
    });
    expect(points[0]).toMatchObject({ assets: 150, net: 120, fixed: 0, investments: 0, estimated: false });
  });

  it('builds the health-score assets total from accounts + available fixed assets + investments', () => {
    expect(combinedWealthAssets(500, { fixedFamilyTotal: 700, investmentMarketTotal: 300, fixedAvailable: true, investmentAvailable: true })).toBe(1500);
    expect(combinedWealthAssets(500, { fixedFamilyTotal: 700, investmentMarketTotal: 300, fixedAvailable: false, investmentAvailable: true })).toBe(800);
    expect(combinedWealthAssets(500, { fixedFamilyTotal: 700, investmentMarketTotal: 300, fixedAvailable: true, investmentAvailable: false })).toBe(1200);
  });
});
