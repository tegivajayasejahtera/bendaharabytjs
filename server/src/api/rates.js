// @ts-check
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { ledgerRates } from "./data.js";
import {
  RATES_PROVIDERS, describeRatesProvider, fetchRates, getMeta,
  isRatesProviderId, resolveRatesProvider, setRatesProvider
} from "../jobs/rates.js";
import { nowIso } from "../db/store.js";
import { addDays } from "../domain/date.js";
import { todayFor } from "./data.js";
import { isInstanceAdmin } from "../v3/spaces.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerRates(router, app) {
  const { db, cfg } = app;

  /** Provider state shared by GET /api/rates, GET/PUT /api/rates/provider. */
  const providerState = () => {
    const active = resolveRatesProvider(cfg, db);
    return {
      provider: active.id,
      name: active.name,
      host: active.host,
      auto: active.auto,
      options: Object.keys(RATES_PROVIDERS).map((id) => {
        const p = describeRatesProvider(cfg, id);
        return { id: p.id, name: p.name, host: p.host, auto: p.auto };
      }),
      last_fetch: getMeta(db, "rates_last_fetch")
    };
  };

  // source of the automatic rates: id/name/host + last fetch, and the allowlisted choices
  router.add("GET", "/api/rates/provider", (/** @type {any} */ c) => {
    sendJson(c.res, 200, providerState());
  });

  // pick the provider (allowlist only - the client never supplies a URL)
  router.add("PUT", "/api/rates/provider", async (/** @type {any} */ c) => {
    if (!isInstanceAdmin(db, c.ident.user.id)) throw new ApiError(403, "forbidden", "Sumber kurs global hanya bisa diubah admin instance.");
    const body = await c.json();
    const id = body && body.provider;
    if (!isRatesProviderId(id)) throw badRequest("Sumber kurs tidak dikenal.", "provider");
    setRatesProvider(db, /** @type {string} */ (id));
    sendJson(c.res, 200, providerState());
  });

  // #15
  router.add("GET", "/api/rates", (/** @type {any} */ c) => {
    const today = todayFor(db, c.ident.ledgerId, cfg.tz);
    const sinceRaw = c.query.get("since");
    if (sinceRaw !== null && !DATE_RE.test(sinceRaw)) throw badRequest("since harus YYYY-MM-DD.", "since");
    const since = sinceRaw || addDays(today, -30);
    const codesRaw = c.query.get("codes");
    const codes = codesRaw ? codesRaw.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean) : null;
    if (codes && codes.some((x) => !/^[A-Z]{3}$/.test(x))) throw badRequest("codes tidak valid.", "codes");
    const rates = ledgerRates(db, c.ident.ledgerId, { since, codes }).map((r) => ({ date: r.date, code: r.code, rate: r.rate, source: r.source }));
    // "latest" always covers every known code (the client needs a rate for any currency it may meet).
    /** @type {Record<string, {date: string, rate: number, source: string}>} */
    const latest = {};
    for (const r of ledgerRates(db, c.ident.ledgerId)) {
      const cur = latest[r.code];
      if (!cur || r.date >= cur.date) latest[r.code] = { date: r.date, rate: r.rate, source: r.source };
    }
    const active = resolveRatesProvider(cfg, db);
    // `provider` stays the legacy host string (null in manual mode); the explicit fields are new.
    sendJson(c.res, 200, {
      base: "IDR",
      provider: active.host,
      provider_id: active.id,
      provider_name: active.name,
      provider_host: active.host,
      provider_auto: active.auto,
      rates,
      latest,
      last_fetch: getMeta(db, "rates_last_fetch")
    });
  });

  const parse = (/** @type {any} */ c) => {
    const date = c.params.date;
    const code = String(c.params.code).toUpperCase();
    if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) throw badRequest("Tanggal harus YYYY-MM-DD.", "date");
    if (!/^[A-Z]{3}$/.test(code) || code === "IDR") throw badRequest("Kode mata uang tidak valid.", "code");
    return { date, code };
  };

  // #16 manual override
  router.add("PUT", "/api/rates/:date/:code", async (/** @type {any} */ c) => {
    if (c.ident.member.role === "viewer") throw new ApiError(403, "read_only");
    const { date, code } = parse(c);
    const body = await c.json();
    const rate = body && body.rate;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 1e9) throw badRequest("Kurs harus lebih dari 0.", "rate");
    const now = nowIso();
    db.prepare(
      "INSERT INTO currency_rates (ledger_id, date, code, rate, source, fetched_at, updated_by) VALUES (?, ?, ?, ?, 'manual', ?, ?) " +
      "ON CONFLICT(ledger_id, date, code) DO UPDATE SET rate = excluded.rate, source = 'manual', fetched_at = excluded.fetched_at, updated_by = excluded.updated_by",
    ).run(c.ident.ledgerId, date, code, rate, now, c.ident.member.id);
    sendJson(c.res, 200, { date, code, rate, source: "manual" });
  });

  // #17 remove manual override
  router.add("DELETE", "/api/rates/:date/:code", (/** @type {any} */ c) => {
    if (c.ident.member.role === "viewer") throw new ApiError(403, "read_only");
    const { date, code } = parse(c);
    const r = db.prepare("DELETE FROM currency_rates WHERE ledger_id = ? AND date = ? AND code = ?").run(c.ident.ledgerId, date, code);
    if (Number(r.changes) === 0) throw new ApiError(404, "not_found");
    sendJson(c.res, 200, { ok: true });
  });

  // #18 fetch now (1 per 10 min); always available, even when the scheduler is disabled
  router.add("POST", "/api/rates/refresh", (/** @type {any} */ c) => {
    if (!resolveRatesProvider(cfg, db).auto) {
      throw new ApiError(409, "manual_provider", "Sumber kurs diatur ke Manual. Bendahara tidak mengambil kurs secara otomatis.");
    }
    app.limiter.hit("rates-refresh", 10 * 60 * 1000);
    app.ratesRefresh = fetchRates(app).catch(() => null);
    sendJson(c.res, 202, { queued: true });
  });
}
