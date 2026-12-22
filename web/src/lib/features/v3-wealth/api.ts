// Typed API helpers for v3 wealth, import and gamification features.
import { ApiError } from '$lib/api/client';
import {
  findListItem, offlineGet, offlineMutate, onlineOnly, optimisticAsset, optimisticAssetsDelete,
  optimisticAssetsUpsert, optimisticDcaItem, optimisticInvestment, optimisticInvestmentTargets,
  optimisticInvestmentsDelete, optimisticInvestmentsUpsert, optimisticTradeItem,
  optimisticTradeOnInvestments, optimisticTradesUpsert, removeListItem, tempIdFor, upsertListItem,
} from '$lib/features/v3-offline';

const enc = (id: string) => encodeURIComponent(id);

export type DepMethod = 'none' | 'straight_line' | 'declining';

export interface FixedAsset {
  id: string;
  name: string;
  category: string;
  purchase_value: number;
  purchase_date: string;
  current_value: number | null;
  depreciation_method: DepMethod;
  depreciation_rate: number;
  useful_life_months: number | null;
  ownership_share: number;
  elapsed_months: number;
  elapsed_years: number;
  value: number;
  family_value: number;
  note: string;
  icon?: string;
  colour?: string;
  liability?: { id: string; name: string; kind: string; currency: string } | null;
}

export interface AssetSummary {
  count: number;
  purchase_total: number;
  current_total: number;
  family_total: number;
}

export interface AssetsResponse {
  items: FixedAsset[];
  summary: AssetSummary;
}

export interface AssetPayload {
  name: string;
  category: string;
  purchase_value: number;
  purchase_date: string;
  depreciation_method: DepMethod;
  depreciation_rate: number;
  useful_life_months: number | null;
  ownership_share: number;
  current_value: number | null;
  note: string;
}

export function getAssets(): Promise<AssetsResponse> {
  return offlineGet<AssetsResponse>('/assets');
}
export async function createAsset(payload: AssetPayload): Promise<{ ok: boolean; item: FixedAsset }> {
  const tempId = tempIdFor('asset');
  return offlineMutate<{ ok: boolean; item: FixedAsset }>({
    method: 'POST', path: '/assets', body: payload, kind: 'asset.create', tempId, refresh: ['/assets'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as AssetPayload;
      if (server) {
        const srv = server as { ok: boolean; item: FixedAsset };
        const prev = await cache.get('/assets');
        if (prev !== null && srv.item) await cache.set('/assets', optimisticAssetsUpsert(prev, srv.item as unknown as Record<string, unknown>));
        return srv;
      }
      const item = optimisticAsset(tempId, body as unknown as Record<string, unknown>) as unknown as FixedAsset;
      await cache.set('/assets', optimisticAssetsUpsert(await cache.get('/assets'), item as unknown as Record<string, unknown>));
      return { ok: true, item };
    },
  });
}
export async function updateAsset(id: string, payload: Partial<AssetPayload>): Promise<{ ok: boolean; item: FixedAsset }> {
  return offlineMutate<{ ok: boolean; item: FixedAsset }>({
    method: 'PATCH', path: '/assets/' + enc(id), body: payload, kind: 'asset.update', refresh: ['/assets'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Partial<AssetPayload>;
      const prev = await cache.get('/assets');
      if (server) {
        const srv = server as { ok: boolean; item: FixedAsset };
        if (prev !== null && srv.item) await cache.set('/assets', optimisticAssetsUpsert(prev, srv.item as unknown as Record<string, unknown>));
        return srv;
      }
      const item = optimisticAsset(id, body as unknown as Record<string, unknown>, findListItem(prev, id)) as unknown as FixedAsset;
      await cache.set('/assets', optimisticAssetsUpsert(prev, item as unknown as Record<string, unknown>));
      return { ok: true, item };
    },
  });
}
export function deleteAsset(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/assets/' + enc(id), kind: 'asset.delete', refresh: ['/assets'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/assets');
      if (prev !== null) await cache.set('/assets', optimisticAssetsDelete(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export type InvType = 'stock' | 'mutual_fund' | 'etf' | 'bond' | 'crypto' | 'gold' | 'silver';

export interface Investment {
  id: string;
  type: InvType;
  symbol: string;
  name: string;
  unit: string;
  price_source: string;
  quantity: number;
  avg_cost: number;
  current_price: number;
  price_updated_at?: string | null;
  target_pct: number | null;
  account_id: string | null;
  note: string;
  market_value: number;
  cost_basis: number;
  unrealized: number;
  unrealized_pct: number;
  trades_count: number;
}

export interface InvestmentSummary {
  market_value: number;
  cost_basis: number;
  unrealized: number;
  by_type: Record<string, { pct: number; value: number }>;
  monthly_dividends: number;
  total_dividends: number;
}

export interface InvestmentsResponse {
  items: Investment[];
  summary: InvestmentSummary;
  targets: Record<string, number>;
}

export interface InvestmentCreate {
  type: InvType;
  symbol: string;
  name: string;
  unit: string;
  price_source: string;
  quantity: number;
  avg_cost: number;
  buy_date: string;
  current_price?: number | null;
  target_pct?: number | null;
  account_id?: string | null;
  note?: string;
}

export interface InvestmentPatch {
  name?: string;
  symbol?: string;
  unit?: string;
  price_source?: string;
  current_price?: number | null;
  target_pct?: number | null;
  account_id?: string | null;
  note?: string;
}

export function getInvestments(): Promise<InvestmentsResponse> {
  return offlineGet<InvestmentsResponse>('/investments');
}
export async function createInvestment(payload: InvestmentCreate): Promise<{ ok: boolean; investment: Investment }> {
  const tempId = tempIdFor('investment');
  const now = new Date().toISOString();
  return offlineMutate<{ ok: boolean; investment: Investment }>({
    method: 'POST', path: '/investments', body: payload, kind: 'investment.create', tempId, refresh: ['/investments'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as InvestmentCreate;
      if (server) {
        const srv = server as { ok: boolean; investment: Investment };
        const prev = await cache.get('/investments');
        if (prev !== null && srv.investment) await cache.set('/investments', optimisticInvestmentsUpsert(prev, srv.investment as unknown as Record<string, unknown>));
        return srv;
      }
      const item = optimisticInvestment(tempId, body as unknown as Record<string, unknown>, undefined, now) as unknown as Investment;
      await cache.set('/investments', optimisticInvestmentsUpsert(await cache.get('/investments'), item as unknown as Record<string, unknown>));
      const tradeId = tempIdFor('trade');
      const buy = optimisticTradeItem(tradeId, tempId, { kind: 'buy', date: body.buy_date, quantity: body.quantity, price: body.avg_cost, note: 'Pembelian awal' }, now);
      const tradesPath = '/investments/' + enc(tempId) + '/trades';
      await cache.set(tradesPath, optimisticTradesUpsert(await cache.get(tradesPath), buy));
      return { ok: true, investment: item };
    },
  });
}
export async function updateInvestment(id: string, payload: InvestmentPatch): Promise<{ ok: boolean; investment: Investment }> {
  return offlineMutate<{ ok: boolean; investment: Investment }>({
    method: 'PATCH', path: '/investments/' + enc(id), body: payload, kind: 'investment.update', refresh: ['/investments'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as InvestmentPatch;
      const prev = await cache.get('/investments');
      if (server) {
        const srv = server as { ok: boolean; investment: Investment };
        if (prev !== null && srv.investment) await cache.set('/investments', optimisticInvestmentsUpsert(prev, srv.investment as unknown as Record<string, unknown>));
        return srv;
      }
      const item = optimisticInvestment(id, body as unknown as Record<string, unknown>, findListItem(prev, id), new Date().toISOString()) as unknown as Investment;
      await cache.set('/investments', optimisticInvestmentsUpsert(prev, item as unknown as Record<string, unknown>));
      return { ok: true, investment: item };
    },
  });
}
export function deleteInvestment(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/investments/' + enc(id), kind: 'investment.delete', refresh: ['/investments'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/investments');
      if (prev !== null) await cache.set('/investments', optimisticInvestmentsDelete(prev, id));
      await cache.delete('/investments/' + enc(id) + '/trades');
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}
export function updateTargets(targets: Record<string, number>): Promise<{ targets: Record<string, number> }> {
  return offlineMutate<{ targets: Record<string, number> }>({
    method: 'PUT', path: '/investments/targets', body: { targets }, kind: 'targets.update', refresh: ['/investments'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as { targets?: Record<string, number> };
      const srv = server as { targets?: Record<string, number> } | undefined;
      const next = srv?.targets ?? body.targets ?? targets;
      const prev = await cache.get('/investments');
      if (prev !== null) await cache.set('/investments', optimisticInvestmentTargets(prev, next));
      return { targets: next };
    },
  });
}
export function refreshMarket(): Promise<{ updated: number; failed: number; items: { symbol: string; ok: boolean; error?: string }[] }> {
  return onlineOnly('/market/refresh', { method: 'POST', body: {} }, 'Sambungkan perangkat ke internet untuk memperbarui harga.');
}

export interface Trade {
  id: string;
  investment_id: string;
  kind: 'buy' | 'sell' | 'dividend';
  date: string;
  quantity: number;
  price: number;
  amount: number;
  note: string;
}

export interface TradeInput {
  kind: 'buy' | 'sell' | 'dividend';
  date: string;
  quantity?: number;
  price?: number;
  amount?: number;
  note?: string;
}

export function getTrades(id: string): Promise<{ items: Trade[] }> {
  return offlineGet<{ items: Trade[] }>('/investments/' + enc(id) + '/trades');
}
export function createTrade(id: string, payload: TradeInput): Promise<{ ok: boolean; investment: Investment; trade: Trade }> {
  const tradeId = tempIdFor('trade');
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  return offlineMutate<{ ok: boolean; investment: Investment; trade: Trade }>({
    method: 'POST', path: '/investments/' + enc(id) + '/trades', body: payload, kind: 'trade.create', refresh: ['/investments'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Record<string, unknown>;
      const tradesPath = '/investments/' + enc(id) + '/trades';
      if (server) {
        const srv = server as { ok?: boolean; investment?: Investment; trade?: Trade };
        const trade = (srv.trade ?? optimisticTradeItem(tradeId, id, body, now)) as unknown as Record<string, unknown>;
        const prevInvRaw = await cache.get('/investments');
        let nextInvRaw: unknown = null;
        if (prevInvRaw !== null) {
          nextInvRaw = optimisticTradeOnInvestments(prevInvRaw, id, body, trade, today);
          if (srv.investment) nextInvRaw = optimisticInvestmentsUpsert(nextInvRaw, srv.investment as unknown as Record<string, unknown>, { total: 0, monthly: 0 });
          await cache.set('/investments', nextInvRaw);
        }
        const prevTrades = await cache.get(tradesPath);
        if (prevTrades !== null) await cache.set(tradesPath, optimisticTradesUpsert(prevTrades, trade));
        const investment = (srv.investment ?? findListItem(nextInvRaw, id) ?? { id }) as unknown as Investment;
        return { ok: true, investment, trade: trade as unknown as Trade };
      }
      const trade = optimisticTradeItem(tradeId, id, body, now) as unknown as Record<string, unknown>;
      const nextInvRaw = optimisticTradeOnInvestments(await cache.get('/investments'), id, body, trade, today);
      await cache.set('/investments', nextInvRaw);
      await cache.set(tradesPath, optimisticTradesUpsert(await cache.get(tradesPath), trade));
      const investment = (findListItem(nextInvRaw, id) ?? { id }) as unknown as Investment;
      return { ok: true, investment, trade: trade as unknown as Trade };
    },
  });
}

export interface DcaPlan {
  id: string;
  investment_id: string | null;
  investment_name: string | null;
  investment_symbol: string | null;
  name: string;
  amount: number;
  frequency: 'weekly' | 'monthly';
  day_of_month: number | null;
  weekday: number | null;
  active: boolean;
  note: string;
}

export interface DcaPayload {
  name: string;
  amount: number;
  frequency: 'weekly' | 'monthly';
  day_of_month: number | null;
  weekday: number | null;
  investment_id: string | null;
  active: boolean;
  note: string;
}

export function getDcaPlans(): Promise<{ items: DcaPlan[] }> {
  return offlineGet<{ items: DcaPlan[] }>('/dca');
}
export async function createDca(payload: DcaPayload): Promise<{ ok: boolean; item: DcaPlan }> {
  const tempId = tempIdFor('dca');
  return offlineMutate<{ ok: boolean; item: DcaPlan }>({
    method: 'POST', path: '/dca', body: payload, kind: 'dca.create', tempId, refresh: ['/dca'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as DcaPayload;
      if (server) {
        const srv = server as { ok: boolean; item: DcaPlan };
        const prev = await cache.get('/dca');
        if (prev !== null && srv.item) await cache.set('/dca', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticDcaItem(tempId, body as unknown as Record<string, unknown>, undefined, await cache.get('/investments')) as unknown as DcaPlan;
      await cache.set('/dca', upsertListItem(await cache.get('/dca'), item as unknown as Record<string, unknown>));
      return { ok: true, item };
    },
  });
}
export async function updateDca(id: string, payload: Partial<DcaPayload>): Promise<{ ok: boolean; item: DcaPlan }> {
  return offlineMutate<{ ok: boolean; item: DcaPlan }>({
    method: 'PATCH', path: '/dca/' + enc(id), body: payload, kind: 'dca.update', refresh: ['/dca'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Partial<DcaPayload>;
      const prev = await cache.get('/dca');
      if (server) {
        const srv = server as { ok: boolean; item: DcaPlan };
        if (prev !== null && srv.item) await cache.set('/dca', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticDcaItem(id, body as unknown as Record<string, unknown>, findListItem(prev, id), await cache.get('/investments')) as unknown as DcaPlan;
      await cache.set('/dca', upsertListItem(prev, item as unknown as Record<string, unknown>));
      return { ok: true, item };
    },
  });
}
export function deleteDca(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/dca/' + enc(id), kind: 'dca.delete', refresh: ['/dca'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/dca');
      if (prev !== null) await cache.set('/dca', removeListItem(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export interface ImportRow {
  row: number;
  date: string | null;
  kind: 'expense' | 'income' | null;
  amount: number | null;
  account: string;
  category: string;
  note: string;
  tags: string[];
  tags_text: string;
  account_id: string | null;
  account_name: string | null;
  category_id: string | null;
  category_name: string | null;
  valid: boolean;
  error: string | null;
  errors: string[];
}

export interface ImportPreview {
  rows: ImportRow[];
  summary: { total: number; valid: number; invalid: number };
  accounts: { id: string; name: string; kind: string; currency: string; archived: boolean }[];
  categories: { id: string; name: string; kind: string; archived: boolean }[];
}

export function previewImport(file: File): Promise<ImportPreview> {
  const form = new FormData();
  form.append('file', file, file.name);
  return onlineOnly<ImportPreview>('/import/preview', { method: 'POST', form, timeoutMs: 30000 }, 'Sambungkan perangkat ke internet untuk melihat pratinjau impor.');
}

export interface BadgeItem {
  key: string;
  name: string;
  description: string;
  earned: boolean;
  earned_at: string | null;
}

export interface Gamification {
  streak: number;
  longest_streak: number;
  level: { index: number; name: string; min_days: number; next_days: number };
  next_level: string | null;
  badges: BadgeItem[];
  summary: { transactions: number; active_days: number };
}

export function getGamification(): Promise<Gamification> {
  return offlineGet<Gamification>('/gamification');
}

/** Cached market ticker read (used by future ticker wiring; TickerStrip currently calls /market/ticker directly). */
export function getMarketTicker(): Promise<unknown> {
  return offlineGet<unknown>('/market/ticker', { timeoutMs: 6000 });
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}
