// Reactive v3 wealth totals shared by Beranda, Kekayaan, Keluarga and finance selectors.
// Loads GET /api/assets and GET /api/investments for the active space, keeps the last successful
// totals cached in localStorage per space (so offline/reload shows the last known wealth), and
// dedupes concurrent refreshes to keep navigation cheap.
import { getAssets, getInvestments } from '$lib/features/v3-wealth/api';
import { t } from '$lib/i18n/lang.svelte';
import { session } from './session.svelte';

export interface WealthFixedAsset {
  id: string;
  name: string;
  category: string;
  purchase_value: number;
  purchase_date: string;
  current_value: number | null;
  depreciation_method: string;
  depreciation_rate: number;
  useful_life_months: number | null;
  ownership_share: number;
  value?: number;
  family_value?: number;
}

export interface WealthInvestment {
  id: string;
  type: string;
  symbol: string;
  name: string;
  quantity: number;
  avg_cost: number;
  current_price: number | null;
  account_id: string | null;
  market_value?: number;
  cost_basis?: number;
}

export interface WealthCache {
  v: 1;
  at: string;
  fixedFamilyTotal: number;
  investmentMarketTotal: number;
  fixedAvailable: boolean;
  investmentAvailable: boolean;
  assets: WealthFixedAsset[];
  investments: WealthInvestment[];
}

export interface ParsedAssets { ok: boolean; items: WealthFixedAsset[]; familyTotal: number }
export interface ParsedInvestments { ok: boolean; items: WealthInvestment[]; marketValue: number }

const CACHE_PREFIX = 'bd.wealth.v1:';

function finiteNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function toFixedAsset(raw: Record<string, unknown>): WealthFixedAsset {
  const share = finiteNumber(raw.ownership_share);
  const usefulLife = finiteNumber(raw.useful_life_months);
  const currentValue = finiteNumber(raw.current_value);
  const out: WealthFixedAsset = {
    id: str(raw.id) || str(raw.name),
    name: str(raw.name) || t('Aset', 'Asset'),
    category: str(raw.category, 'lainnya'),
    purchase_value: Math.max(0, Math.round(finiteNumber(raw.purchase_value) ?? 0)),
    purchase_date: str(raw.purchase_date),
    current_value: currentValue === null ? null : Math.max(0, Math.round(currentValue)),
    depreciation_method: str(raw.depreciation_method, 'none'),
    depreciation_rate: finiteNumber(raw.depreciation_rate) ?? 0,
    useful_life_months: usefulLife === null ? null : Math.max(1, Math.round(usefulLife)),
    ownership_share: share === null ? 100 : Math.max(0, Math.min(100, share))
  };
  const value = finiteNumber(raw.value);
  if (value !== null) out.value = Math.round(value);
  const family = finiteNumber(raw.family_value);
  if (family !== null) out.family_value = Math.round(family);
  return out;
}

function toInvestment(raw: Record<string, unknown>): WealthInvestment {
  const price = finiteNumber(raw.current_price);
  const out: WealthInvestment = {
    id: str(raw.id) || str(raw.symbol),
    type: str(raw.type, 'stock'),
    symbol: str(raw.symbol),
    name: str(raw.name) || str(raw.symbol) || t('Investasi', 'Investment'),
    quantity: finiteNumber(raw.quantity) ?? 0,
    avg_cost: finiteNumber(raw.avg_cost) ?? 0,
    current_price: price,
    account_id: typeof raw.account_id === 'string' ? raw.account_id : null
  };
  const mv = finiteNumber(raw.market_value);
  if (mv !== null) out.market_value = Math.round(mv);
  const cb = finiteNumber(raw.cost_basis);
  if (cb !== null) out.cost_basis = Math.round(cb);
  return out;
}

function fallbackAssetFamilyTotal(items: WealthFixedAsset[]): number {
  let total = 0;
  for (const a of items) {
    if (a.family_value != null) total += a.family_value;
    else total += Math.round(((a.value ?? a.purchase_value) * a.ownership_share) / 100);
  }
  return Math.max(0, Math.round(total));
}

function investmentMarketValue(it: WealthInvestment): number {
  if (it.market_value != null) return it.market_value;
  const price = it.current_price ?? it.avg_cost;
  return Math.round(it.quantity * price);
}

/** Normalise one GET /api/assets payload (tolerates lighter/older payloads). */
export function parseAssetsPayload(raw: unknown): ParsedAssets {
  if (!raw || typeof raw !== 'object') return { ok: false, items: [], familyTotal: 0 };
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : null;
  const summary = obj.summary && typeof obj.summary === 'object' ? (obj.summary as Record<string, unknown>) : null;
  if (!rawItems && !summary) return { ok: false, items: [], familyTotal: 0 };
  const items: WealthFixedAsset[] = [];
  if (rawItems) {
    for (const row of rawItems) if (row && typeof row === 'object') items.push(toFixedAsset(row as Record<string, unknown>));
  }
  const total = summary ? finiteNumber(summary.family_total) : null;
  return { ok: true, items, familyTotal: total === null ? fallbackAssetFamilyTotal(items) : Math.max(0, Math.round(total)) };
}

/** Normalise one GET /api/investments payload. */
export function parseInvestmentsPayload(raw: unknown): ParsedInvestments {
  if (!raw || typeof raw !== 'object') return { ok: false, items: [], marketValue: 0 };
  const obj = raw as Record<string, unknown>;
  const rawItems = Array.isArray(obj.items) ? obj.items : null;
  const summary = obj.summary && typeof obj.summary === 'object' ? (obj.summary as Record<string, unknown>) : null;
  if (!rawItems && !summary) return { ok: false, items: [], marketValue: 0 };
  const items: WealthInvestment[] = [];
  if (rawItems) {
    for (const row of rawItems) if (row && typeof row === 'object') items.push(toInvestment(row as Record<string, unknown>));
  }
  const total = summary ? finiteNumber(summary.market_value) : null;
  const derived = items.reduce((s, it) => s + investmentMarketValue(it), 0);
  return { ok: true, items, marketValue: total === null ? derived : Math.max(0, Math.round(total)) };
}

function cacheKey(spaceId: string): string {
  return CACHE_PREFIX + spaceId;
}

export function readWealthCache(spaceId: string): WealthCache | null {
  if (!spaceId || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(cacheKey(spaceId));
    if (!raw) return null;
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object') return null;
    const at = str(obj.at);
    const assets = Array.isArray(obj.assets) ? (obj.assets as Record<string, unknown>[]).filter((a) => a && typeof a === 'object').map(toFixedAsset) : [];
    const investments = Array.isArray(obj.investments) ? (obj.investments as Record<string, unknown>[]).filter((i) => i && typeof i === 'object').map(toInvestment) : [];
    const fixedAvailable = obj.fixedAvailable === true;
    const investmentAvailable = obj.investmentAvailable === true;
    if (!at && !fixedAvailable && !investmentAvailable) return null;
    return {
      v: 1,
      at: at || '',
      fixedFamilyTotal: Math.max(0, Math.round(finiteNumber(obj.fixedFamilyTotal) ?? 0)),
      investmentMarketTotal: Math.max(0, Math.round(finiteNumber(obj.investmentMarketTotal) ?? 0)),
      fixedAvailable,
      investmentAvailable,
      assets,
      investments
    };
  } catch {
    return null;
  }
}

function writeWealthCache(spaceId: string, data: WealthCache): void {
  if (!spaceId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(cacheKey(spaceId), JSON.stringify(data));
  } catch {
    /* storage unavailable or full: keep the in-memory totals */
  }
}

class WealthStore {
  /** Bumped whenever the exposed totals/items change; selectors key memoised values on it. */
  rev = $state(0);
  spaceId = $state('');
  loading = $state(false);
  /** True once the current space has cache data or at least one fetch has settled. */
  loaded = $state(false);
  error = $state<string | null>(null);
  fixedFamilyTotal = $state(0);
  investmentMarketTotal = $state(0);
  fixedAvailable = $state(false);
  investmentAvailable = $state(false);
  assets = $state.raw<WealthFixedAsset[]>([]);
  investments = $state.raw<WealthInvestment[]>([]);
  loadedAt = $state<string | null>(null);

  /** Items for optional history/detail views (current fixed assets and investments). */
  get items(): { assets: WealthFixedAsset[]; investments: WealthInvestment[] } {
    return { assets: this.assets, investments: this.investments };
  }

  #space = '';
  #seq = 0;
  #inflight: Promise<void> | null = null;

  /** Point the store at a space, immediately loading its cached totals and clearing the previous space. */
  useSpace(spaceId: string): void {
    if (this.#space === spaceId) return;
    this.#space = spaceId;
    this.spaceId = spaceId;
    this.#seq++;
    this.#inflight = null;
    this.loading = false;
    this.error = null;
    const cached = spaceId ? readWealthCache(spaceId) : null;
    if (cached) {
      this.fixedFamilyTotal = cached.fixedFamilyTotal;
      this.investmentMarketTotal = cached.investmentMarketTotal;
      this.fixedAvailable = cached.fixedAvailable;
      this.investmentAvailable = cached.investmentAvailable;
      this.assets = cached.assets;
      this.investments = cached.investments;
      this.loadedAt = cached.at || null;
      this.loaded = true;
    } else {
      this.fixedFamilyTotal = 0;
      this.investmentMarketTotal = 0;
      this.fixedAvailable = false;
      this.investmentAvailable = false;
      this.assets = [];
      this.investments = [];
      this.loadedAt = null;
      this.loaded = !spaceId;
    }
    this.rev++;
  }

  /** Load cache for the space and fetch once (unless cached data already loaded and force is false). */
  ensure(spaceId = session.ledgerId, opts: { force?: boolean } = {}): Promise<void> {
    if (!spaceId) return Promise.resolve();
    this.useSpace(spaceId);
    if (!opts.force && this.loaded && this.loadedAt) return Promise.resolve();
    return this.refresh(spaceId);
  }

  /** Fetch assets + investments for the space (deduped while in flight, stale responses ignored). */
  refresh(spaceId = this.#space || session.ledgerId): Promise<void> {
    if (!spaceId) return Promise.resolve();
    if (this.#space !== spaceId) this.useSpace(spaceId);
    if (this.#inflight) return this.#inflight;
    const seq = ++this.#seq;
    this.loading = true;
    this.error = null;
    const run = (async () => {
      try {
        const [assetsRes, investmentsRes] = await Promise.allSettled([
          getAssets(),
          getInvestments()
        ]);
        if (seq !== this.#seq || this.#space !== spaceId) return;
        let changed = false;
        const failed: string[] = [];
        if (assetsRes.status === 'fulfilled') {
          const parsed = parseAssetsPayload(assetsRes.value);
          if (parsed.ok) {
            this.assets = parsed.items;
            this.fixedFamilyTotal = parsed.familyTotal;
            this.fixedAvailable = true;
            changed = true;
          } else failed.push(t('aset tetap', 'fixed assets'));
        } else failed.push(t('aset tetap', 'fixed assets'));
        if (investmentsRes.status === 'fulfilled') {
          const parsed = parseInvestmentsPayload(investmentsRes.value);
          if (parsed.ok) {
            this.investments = parsed.items;
            this.investmentMarketTotal = parsed.marketValue;
            this.investmentAvailable = true;
            changed = true;
          } else failed.push(t('investasi', 'investments'));
        } else failed.push(t('investasi', 'investments'));
        if (failed.length) {
          this.error = t('Gagal memuat ' + failed.join(' dan ') + '.', 'Failed to load ' + failed.join(' and ') + '.');
        }
        this.loaded = true;
        if (changed) {
          const at = new Date().toISOString();
          this.loadedAt = at;
          this.rev++;
          writeWealthCache(spaceId, {
            v: 1,
            at,
            fixedFamilyTotal: this.fixedFamilyTotal,
            investmentMarketTotal: this.investmentMarketTotal,
            fixedAvailable: this.fixedAvailable,
            investmentAvailable: this.investmentAvailable,
            assets: this.assets,
            investments: this.investments
          });
        }
      } finally {
        if (seq === this.#seq) {
          this.loading = false;
          this.#inflight = null;
        }
      }
    })();
    this.#inflight = run;
    return run;
  }

  /** Forget the in-memory state (localStorage cache stays for the space). */
  clear(): void {
    this.useSpace('');
  }
}

export const wealth = new WealthStore();
