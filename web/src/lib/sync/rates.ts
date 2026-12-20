// Currency rates cache (SPEC §5.4, §5.5, §6.4 "Rates").
import { api } from '$lib/api/client';
import { allRates, metaGet, metaSet, putRates } from '$lib/db/idb';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { addDays } from '$domain/date.js';
import type { RateRow, RatesResponse } from '$lib/api/types';

const SIX_HOURS = 6 * 3600 * 1000;
/** Device cache of the provider state, so Pengaturan > Mata uang renders offline. */
const PROVIDER_META_KEY = 'rates_provider_info';

/** One selectable automatic rate source (ids come from the server allowlist). */
export interface RatesProviderOption { id: string; name: string; host: string | null; auto: boolean }

/** Payload of GET/PUT /api/rates/provider. */
export interface RatesProviderState {
  provider: string;
  name: string;
  host: string | null;
  auto: boolean;
  options: RatesProviderOption[];
  last_fetch: {
    at?: string; ok?: boolean; provider?: string;
    /** Bank Indonesia metadata: newest JISDOR business date used and its USD/IDR rate. */
    bi_date?: string | null; usd_rate?: number | null;
    /** false when only the er-api supplement answered (or only BI answered). */
    supplement?: boolean; supplement_host?: string | null;
    fallback?: boolean; error?: string | null;
  } | null;
}

/** GET /api/rates: the legacy `provider` host string plus the explicit provider fields. */
type RatesPayload = Omit<RatesResponse, 'provider' | 'last_fetch'> & {
  provider: string | null;
  provider_id?: string;
  provider_name?: string;
  provider_host?: string | null;
  provider_auto?: boolean;
  last_fetch: RatesProviderState['last_fetch'];
};

/** Rendered before the server answers (and offline), mirroring the server-side allowlist. */
export const RATES_PROVIDER_FALLBACK: RatesProviderOption[] = [
  { id: 'bi', name: 'Bank Indonesia (JISDOR)', host: 'www.bi.go.id', auto: true },
  { id: 'er-api', name: 'ExchangeRate-API', host: 'open.er-api.com', auto: true },
  { id: 'frankfurter', name: 'Frankfurter (ECB)', host: 'api.frankfurter.app', auto: true },
  { id: 'manual', name: 'Manual', host: null, auto: false }
];

export async function refreshRates(force = false): Promise<void> {
  const fetchedAt = await metaGet<string>('rates_fetched_at');
  if (!force && fetchedAt && Date.now() - new Date(fetchedAt).getTime() < SIX_HOURS) return;
  const currencies = ledger.setting<string[]>('currencies').filter((c) => c !== 'IDR');
  const known = await allRates();
  const lastDate = known.reduce((m, r) => (r.date > m ? r.date : m), '');
  const since = lastDate ? addDays(lastDate, -1) : addDays(session.today, -400);
  const q = '?since=' + since + (currencies.length ? '&codes=' + currencies.join(',') : '');
  const res = await api<RatesPayload>('/rates' + q);
  const rows: RateRow[] = [...res.rates];
  for (const [code, v] of Object.entries(res.latest ?? {})) rows.push({ code, date: v.date, rate: v.rate, source: v.source ?? 'auto' });
  await putRates(rows);
  await metaSet('rates_latest', res.latest ?? {});
  await metaSet('rates_fetched_at', new Date().toISOString());
  // Cache the provider info carried by the payload (options are kept from the last /rates/provider read).
  if (res.provider_id) {
    const prev = await getRatesProvider();
    await metaSet(PROVIDER_META_KEY, {
      provider: res.provider_id,
      name: res.provider_name ?? res.provider_id,
      host: res.provider_host ?? res.provider,
      auto: res.provider_auto ?? res.provider_id !== 'manual',
      options: prev?.options?.length ? prev.options : RATES_PROVIDER_FALLBACK,
      last_fetch: res.last_fetch
    } satisfies RatesProviderState);
  }
  ledger.setRates(await allRates());
}

/**
 * Which source the automatic rates come from, as last read from the server. Cached on the device,
 * so the picker and the "Kurs dari …" caption still render offline.
 */
export async function getRatesProvider(): Promise<RatesProviderState | null> {
  try {
    return (await metaGet<RatesProviderState>(PROVIDER_META_KEY)) ?? null;
  } catch {
    return null;
  }
}

/** GET /api/rates/provider: active source, last fetch and the allowlisted choices. */
export async function refreshRatesProvider(): Promise<RatesProviderState> {
  const state = await api<RatesProviderState>('/rates/provider');
  await metaSet(PROVIDER_META_KEY, state);
  return state;
}

/**
 * Pick the automatic rate source (server validates against its allowlist; the client never sends a
 * URL). Persisted in schema_meta, so it applies to the whole household. Re-reads the rates when the
 * new source is automatic so the list reflects the stored rows right away.
 */
export async function setRatesProvider(provider: string): Promise<RatesProviderState> {
  const state = await api<RatesProviderState>('/rates/provider', { method: 'PUT', body: { provider } });
  await metaSet(PROVIDER_META_KEY, state);
  if (state.auto) await refreshRates(true).catch(() => {});
  return state;
}

/** Manual override for (date, code) in the ledger (Pengaturan > Mata uang). Online only. */
export async function setManualRate(date: string, code: string, rate: number): Promise<void> {
  await api('/rates/' + date + '/' + code, { method: 'PUT', body: { rate } });
  await refreshRates(true);
}

export async function clearManualRate(date: string, code: string): Promise<void> {
  await api('/rates/' + date + '/' + code, { method: 'DELETE' });
  await refreshRates(true);
}

export async function fetchRatesNow(): Promise<void> {
  await api('/rates/refresh', { method: 'POST', body: {} });
  // Bank Indonesia's fetch can need a second attempt (+ the er-api supplement) before it lands.
  await new Promise((r) => setTimeout(r, 3000));
  await refreshRates(true);
  await refreshRatesProvider().catch(() => {});
}
