// @ts-check
import { todayIn } from "../domain/date.js";
import { withTx } from "../db/db.js";
import { nowIso } from "../db/store.js";

/**
 * Rate provider catalogue (SPEC §5.4). The client may only pick an id from this allowlist; it never
 * supplies a URL. 'manual' disables the automatic fetch: only manual overrides are used.
 *
 * 'bi' is the default: Bank Indonesia's public JISDOR webservice gives the official USD/IDR reference
 * rate (one published value per business day). That endpoint only covers USD, so a BI fetch writes
 * USD from JISDOR and takes every other currency from RATES_URL (er-api); when bi.go.id is
 * unreachable the whole set falls back to er-api so daily rates never stop (source is recorded in
 * `rates_last_fetch` and shown in Pengaturan). The other JSON providers answer
 * `{ rates: { IDR: <rupiah per USD> } }` (frankfurter's base is USD too).
 */
export const RATES_PROVIDERS = {
  bi: {
    id: "bi",
    name: "Bank Indonesia (JISDOR)",
    host: "www.bi.go.id",
    url: "https://www.bi.go.id/biwebservice/wskursbi.asmx/getSubKursJisdor1",
    auto: true,
    kind: "bi",
  },
  "er-api": {
    id: "er-api",
    name: "ExchangeRate-API",
    host: "open.er-api.com",
    url: "https://open.er-api.com/v6/latest/USD",
    auto: true,
  },
  frankfurter: {
    id: "frankfurter",
    name: "Frankfurter (ECB)",
    host: "api.frankfurter.app",
    url: "https://api.frankfurter.app/latest?from=USD",
    auto: true,
  },
  manual: {
    id: "manual",
    name: "Manual",
    host: null,
    url: null,
    auto: false,
  },
};

/** schema_meta key holding the chosen provider id. */
export const RATES_PROVIDER_KEY = "rates_provider";

/** @param {unknown} id */
export function isRatesProviderId(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(RATES_PROVIDERS, id);
}

/**
 * Describe one provider: the URL actually fetched and the host shown to the user. er-api and bi
 * honour the env overrides, so the reported host is the host we really call.
 * @param {import("../config.js").Config} cfg
 * @param {string} id
 * @returns {{id: string, name: string, host: string | null, url: string | null, auto: boolean}}
 */
export function describeRatesProvider(cfg, id) {
  const key = /** @type {keyof typeof RATES_PROVIDERS} */ (isRatesProviderId(id) ? id : "bi");
  const def = RATES_PROVIDERS[key];
  let url = def.url;
  let host = def.host;
  if (def.id === "bi") {
    const base = String(cfg.ratesBiUrl || "https://www.bi.go.id/biwebservice/wskursbi.asmx").replace(/\/+$/, "");
    url = base + "/getSubKursJisdor1";
    try { host = new URL(base).hostname; } catch { /* keep the default host */ }
  } else if (def.id === "er-api") {
    url = cfg.ratesUrl || def.url;
    try { host = new URL(/** @type {string} */ (url)).hostname; } catch { /* keep the default host */ }
  }
  return { id: def.id, name: def.name, host, url, auto: def.auto };
}

/**
 * Selected provider id: schema_meta wins, then RATES_PROVIDER (cfg.ratesProvider), then Bank Indonesia.
 * @param {any} db
 * @param {import("../config.js").Config} [cfg]
 */
export function getRatesProviderId(db, cfg) {
  const stored = getMeta(db, RATES_PROVIDER_KEY);
  if (isRatesProviderId(stored)) return /** @type {string} */ (stored);
  if (cfg && isRatesProviderId(cfg.ratesProvider)) return cfg.ratesProvider;
  return "bi";
}

/**
 * Fully resolved active provider.
 * @param {import("../config.js").Config} cfg
 * @param {any} db
 */
export function resolveRatesProvider(cfg, db) {
  return describeRatesProvider(cfg, getRatesProviderId(db, cfg));
}

/**
 * Persist the provider choice (callers validate against the allowlist first).
 * @param {any} db
 * @param {string} id
 */
export function setRatesProvider(db, id) {
  setMeta(db, RATES_PROVIDER_KEY, id);
  return id;
}

/** Error thrown when the automatic fetch is disabled ('manual'). */
function manualProviderError() {
  const e = /** @type {Error & {code?: string}} */ (new Error("Sumber kurs disetel manual: tidak ada pengambilan otomatis."));
  e.code = "manual_provider";
  return e;
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref(); });

/**
 * Parse the .NET DataSet XML the BI webservice returns (`<Table><col>value</col>…</Table>`).
 * @param {string} xml
 * @returns {Record<string, string>[]}
 */
export function parseDatasetRows(xml) {
  const rows = [];
  for (const m of String(xml).matchAll(/<Table[^>]*>([\s\S]*?)<\/Table>/g)) {
    /** @type {Record<string, string>} */
    const cells = {};
    for (const c of m[1].matchAll(/<([a-z_]+)>([^<]*)<\/\1>/g)) cells[c[1]] = c[2].trim();
    if (Object.keys(cells).length) rows.push(cells);
  }
  return rows;
}

/**
 * Latest USD/IDR JISDOR row from a getSubKursJisdor1 payload. JISDOR publishes one mid rate per
 * business day, so beli === jual; the midpoint is used if a future payload ever differs.
 * @param {string} xml
 * @returns {{date: string, rate: number}}
 */
export function parseJisdor(xml) {
  let best = null;
  for (const row of parseDatasetRows(xml)) {
    if (String(row.mts_subkursasing ?? "").trim().toUpperCase() !== "USD") continue;
    const date = String(row.tgl_subkursasing ?? "").slice(0, 10);
    const beli = Number(row.beli_subkursasing);
    const jual = Number(row.jual_subkursasing);
    const rate = beli > 0 && jual > 0 ? (beli + jual) / 2 : beli || jual || 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(rate) || !(rate > 0)) continue;
    if (!best || date > best.date) best = { date, rate };
  }
  if (!best) throw new Error("payload JISDOR tidak berisi baris USD");
  return best;
}

/**
 * Fetch the latest USD/IDR JISDOR value. Two attempts cover the occasional WAF connection reset;
 * the caller still falls back to er-api when both fail.
 * @param {import("../config.js").Config} cfg
 * @param {typeof fetch} f
 */
async function fetchJisdor(cfg, f) {
  const url = String(cfg.ratesBiUrl).replace(/\/+$/, "") + "/getSubKursJisdor1";
  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await f(url, {
        signal: AbortSignal.timeout(15000),
        headers: {
          "User-Agent": cfg.ratesBiUserAgent,
          Accept: "text/xml, application/xml;q=0.9,*/*;q=0.8",
        },
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      if (!/<DataSet[\s>]/.test(text)) throw new Error("BI bukan payload DataSet XML");
      return parseJisdor(text);
    } catch (e) {
      last = e;
      if (attempt === 0) await sleep(1500);
    }
  }
  throw last;
}

/**
 * Fetch the JSON provider map: code -> rupiah per 1 unit (IDR rows are skipped).
 * @param {string} url
 * @param {typeof fetch} f
 * @returns {Promise<Map<string, number>>}
 */
async function fetchJsonRates(url, f) {
  const res = await f(url, { signal: AbortSignal.timeout(12000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const json = /** @type {any} */ (await res.json());
  const rates = json && json.rates;
  if (!rates || typeof rates.IDR !== "number" || !(rates.IDR > 0)) throw new Error("payload kurs tidak punya IDR");
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const [code, v] of Object.entries(rates)) {
    if (code === "IDR" || !/^[A-Z]{3}$/.test(code) || typeof v !== "number" || !(v > 0) || !Number.isFinite(v)) continue;
    const rate = rates.IDR / v;
    if (Number.isFinite(rate) && rate > 0) out.set(code, rate);
  }
  return out;
}

/**
 * Upsert the resolved rates for one day (auto rows; manual overrides are never touched) and record
 * the fetch result in schema_meta in the same transaction.
 * @param {any} db
 * @param {string} today
 * @param {string} now
 * @param {Map<string, number>} entries
 * @param {Record<string, unknown>} meta
 */
function storeRates(db, today, now, entries, meta) {
  let count = 0;
  withTx(db, () => {
    const st = db.prepare(
      "INSERT INTO currency_rates (ledger_id, date, code, rate, source, fetched_at) VALUES ('*', ?, ?, ?, 'auto', ?) " +
      "ON CONFLICT(ledger_id, date, code) DO UPDATE SET rate = excluded.rate, fetched_at = excluded.fetched_at WHERE currency_rates.source = 'auto'",
    );
    for (const [code, rate] of entries) {
      st.run(today, code, rate, now);
      count++;
    }
    setMeta(db, "rates_last_fetch", meta);
  });
  return count;
}

/**
 * Fetch daily rates from the active provider and store them as global auto rows (SPEC §5.4).
 * rateIDR(code) = rates.IDR / rates[code] (rupiah per 1 unit); re-fetching the same day overwrites
 * auto rows and never touches manual overrides (those live under a ledger id).
 * Throws `code: "manual_provider"` when the active provider is 'manual'.
 * @param {any} app
 * @param {{fetchImpl?: typeof fetch, now?: Date}} [opts]
 * @returns {Promise<{count: number, ms: number, provider: string, usd_date?: string | null}>}
 */
export async function fetchRates(app, opts = {}) {
  const { cfg, log } = app;
  const f = opts.fetchImpl || fetch;
  const provider = resolveRatesProvider(cfg, app.db);
  if (!provider.auto) {
    log.info("rates_skipped", { provider: provider.id, reason: "manual" });
    throw manualProviderError();
  }
  const t0 = Date.now();
  if (provider.id === "bi") return fetchBankIndonesiaRates(app, f, opts, provider, t0);
  return fetchJsonProviderRates(app, f, opts, provider, t0);
}

/**
 * JSON providers (er-api, frankfurter): one request, every currency.
 * @param {any} app
 * @param {typeof fetch} f
 * @param {{now?: Date}} opts
 * @param {{id: string}} provider
 * @param {number} t0
 */
async function fetchJsonProviderRates(app, f, opts, provider, t0) {
  const { db, cfg, log } = app;
  const today = todayIn(cfg.tz, opts.now);
  const now = nowIso();
  try {
    const map = await fetchJsonRates(provider.id === "er-api" ? cfg.ratesUrl : /** @type {string} */ (provider.url), f);
    const count = storeRates(db, today, now, map, { at: now, ok: true, provider: provider.id });
    const ms = Date.now() - t0;
    log.info("rates_fetched", { count, ms, provider: provider.id });
    return { count, ms, provider: provider.id };
  } catch (e) {
    try { setMeta(db, "rates_last_fetch", { at: nowIso(), ok: false, provider: provider.id }); } catch { /* db closing */ }
    log.warn("rates_failed", { err: String(/** @type {Error} */ (e).message), provider: provider.id });
    throw e;
  }
}

/**
 * Default provider: USD from Bank Indonesia's JISDOR, other currencies from the er-api supplement.
 * If bi.go.id is unreachable the supplement alone fills every currency (fallback recorded in meta).
 * @param {any} app
 * @param {typeof fetch} f
 * @param {{now?: Date}} opts
 * @param {{id: string}} provider
 * @param {number} t0
 */
async function fetchBankIndonesiaRates(app, f, opts, provider, t0) {
  const { db, cfg, log } = app;
  const today = todayIn(cfg.tz, opts.now);
  const now = nowIso();
  let supplementHost = "open.er-api.com";
  try { supplementHost = new URL(cfg.ratesUrl).hostname; } catch { /* keep the default */ }
  /** @type {{date: string, rate: number} | null} */
  let bi = null;
  /** @type {Map<string, number> | null} */
  let supplement = null;
  let biError = "";
  let supplementError = "";
  try {
    bi = await fetchJisdor(cfg, f);
  } catch (e) {
    biError = String(/** @type {Error} */ (e).message || e);
    log.warn("rates_bi_failed", { err: biError, fallback: "er-api" });
  }
  try {
    supplement = await fetchJsonRates(cfg.ratesUrl, f);
  } catch (e) {
    supplementError = String(/** @type {Error} */ (e).message || e);
    log.warn("rates_supplement_failed", { err: supplementError });
  }
  if (!bi && !supplement) {
    try { setMeta(db, "rates_last_fetch", { at: nowIso(), ok: false, provider: "bi", error: biError || supplementError }); } catch { /* db closing */ }
    const e = /** @type {Error & {code?: string}} */ (new Error("Kurs Bank Indonesia dan cadangan gagal: " + (biError || supplementError)));
    e.code = "rates_failed";
    throw e;
  }
  /** @type {Map<string, number>} */
  const entries = new Map();
  if (bi) entries.set("USD", bi.rate);
  if (supplement) for (const [code, rate] of supplement) if (!entries.has(code)) entries.set(code, rate);
  const meta = {
    at: now,
    ok: true,
    provider: "bi",
    bi_date: bi ? bi.date : null,
    usd_rate: bi ? bi.rate : null,
    supplement: !!supplement,
    supplement_host: supplementHost,
    fallback: !bi,
    error: bi ? null : biError || null,
    supplement_error: supplement ? null : supplementError || null,
  };
  const count = storeRates(db, today, now, entries, meta);
  const ms = Date.now() - t0;
  log.info("rates_fetched", { count, ms, provider: "bi", bi_date: meta.bi_date, fallback: meta.fallback });
  return { count, ms, provider: "bi", usd_date: meta.bi_date };
}

/** @param {any} db @param {string} key @param {unknown} value */
export function setMeta(db, key, value) {
  db.prepare("INSERT INTO schema_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));
}

/** @param {any} db @param {string} key */
export function getMeta(db, key) {
  const r = db.prepare("SELECT value FROM schema_meta WHERE key = ?").get(key);
  if (!r) return null;
  try { return JSON.parse(r.value); } catch { return null; }
}

/**
 * Run a fetch with the retry schedule (15, 30, 60 min by default), then give up until the next day.
 * Returns null without calling the provider when the active provider is 'manual' (the scheduler then
 * simply does nothing, including the startup catch-up fetch).
 * @param {any} app
 * @param {number[]} [delaysMs]
 * @param {() => boolean} [stopped]
 */
export async function fetchWithRetry(app, delaysMs = [15, 30, 60].map((m) => m * 60000), stopped = () => false) {
  const provider = resolveRatesProvider(app.cfg, app.db);
  if (!provider.auto) {
    app.log.info("rates_skipped", { provider: provider.id, reason: "manual" });
    return null;
  }
  for (let i = 0; ; i++) {
    try {
      return await fetchRates(app);
    } catch {
      if (i >= delaysMs.length || stopped()) return null;
      await new Promise((r) => { const t = setTimeout(r, delaysMs[i]); t.unref(); });
      if (stopped()) return null;
    }
  }
}

/** True when a global auto rate exists for today (household date). @param {any} app */
export function hasRatesToday(app) {
  const today = todayIn(app.cfg.tz);
  return !!app.db.prepare("SELECT 1 FROM currency_rates WHERE ledger_id = '*' AND date = ? LIMIT 1").get(today);
}
