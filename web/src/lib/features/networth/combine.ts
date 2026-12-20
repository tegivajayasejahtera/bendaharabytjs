// Pure combination of account-based net worth with v3 fixed assets and investments.
// Accounts never include the v3 assets/investments tables, so the three sources are additive:
// - accounts (balance.js): cash, bank, ewallet, loan_receivable minus credit_card, loan_payable
// - assets: server summary.family_total (owned share of depreciated fixed assets)
// - investments: server summary.market_value (quantity x current price)
// Historical points use assetValue() at each month-end for fixed assets and today's investment
// market value flat, so earlier points are flagged as estimates.
import { assetValue } from '$domain/v3-finance.js';

export interface AccountsNetWorthPoint {
  date: string;
  assets: number;
  liabilities: number;
  net: number;
}

export interface FixedAssetLike {
  purchase_value?: number | null;
  purchase_date?: string | null;
  current_value?: number | null;
  depreciation_method?: string | null;
  depreciation_rate?: number | null;
  useful_life_months?: number | null;
  ownership_share?: number | null;
  family_value?: number | null;
  value?: number | null;
}

export interface WealthInputs {
  fixedFamilyTotal: number;
  investmentMarketTotal: number;
  fixedAssets: FixedAssetLike[];
  fixedAvailable: boolean;
  investmentAvailable: boolean;
}

export interface CombinedNetWorthPoint {
  date: string;
  /** Accounts assets only (cash, bank, e-wallet, receivables). */
  accountsAssets: number;
  fixed: number;
  investments: number;
  /** accountsAssets + fixed + investments. */
  assets: number;
  liabilities: number;
  net: number;
  /** True when fixed assets / investments use an approximation for this point. */
  estimated: boolean;
  fixedAvailable: boolean;
  investmentAvailable: boolean;
}

/** Family share of one fixed asset at a date, using the shared v3 depreciation helper. */
export function fixedAssetFamilyValueAt(asset: FixedAssetLike, date: string): number {
  try {
    const result = assetValue(asset, date) as { family_value?: number } | null;
    const n = Number(result?.family_value ?? 0);
    return Number.isFinite(n) ? Math.round(n) : 0;
  } catch {
    return 0;
  }
}

/** Sum of family shares for fixed assets at a past date. */
export function fixedFamilyValueAt(assets: FixedAssetLike[], date: string): number {
  let total = 0;
  for (const asset of assets) total += fixedAssetFamilyValueAt(asset, date);
  return total;
}

export function combinedWealthAssets(accountsAssets: number, w: Pick<WealthInputs, 'fixedFamilyTotal' | 'investmentMarketTotal' | 'fixedAvailable' | 'investmentAvailable'>): number {
  return accountsAssets + (w.fixedAvailable ? w.fixedFamilyTotal : 0) + (w.investmentAvailable ? w.investmentMarketTotal : 0);
}

/** Combine account net-worth points with fixed assets and investments. */
export function combineNetWorth(accountsPoints: AccountsNetWorthPoint[], w: WealthInputs): CombinedNetWorthPoint[] {
  const lastIndex = accountsPoints.length - 1;
  const hasFixed = w.fixedAvailable && (w.fixedAssets.length > 0 || w.fixedFamilyTotal !== 0);
  const hasInvestments = w.investmentAvailable && w.investmentMarketTotal !== 0;
  return accountsPoints.map((p, i) => {
    const isNow = i === lastIndex;
    const fixed = w.fixedAvailable ? (isNow ? w.fixedFamilyTotal : fixedFamilyValueAt(w.fixedAssets, p.date)) : 0;
    const investments = w.investmentAvailable ? w.investmentMarketTotal : 0;
    const assets = p.assets + fixed + investments;
    return {
      date: p.date,
      accountsAssets: p.assets,
      fixed,
      investments,
      assets,
      liabilities: p.liabilities,
      net: assets - p.liabilities,
      estimated: !isNow && (hasFixed || hasInvestments),
      fixedAvailable: w.fixedAvailable,
      investmentAvailable: w.investmentAvailable
    };
  });
}
