// @ts-check
// v3 wealth features: fixed assets, investments, trades, DCA, allocation targets, market prices/ticker.
import { ApiError, badRequest } from "../../http/errors.js";
import { sendJson } from "../../http/respond.js";
import { withTx } from "../../db/db.js";
import { getRaw, insertRow, nowIso, updateRow } from "../../db/store.js";
import { uuidv7 } from "../../domain/uuid.js";
import { todayFor, ledgerRates } from "../../api/data.js";
import {
  bodyOf, bool, dateField, elapsedMonths, fetchJson, has, int, liveAccount, liveInvestment, liveRow,
  num, readCache, requireWriter, round2, roundTo, text, writeCache,
} from "./util.js";

const ASSET_METHODS = ["none", "straight_line", "declining"];
const INV_TYPES = ["stock", "mutual_fund", "etf", "bond", "crypto", "gold", "silver"];
const PRICE_SOURCES = ["manual", "yahoo", "coingecko", "goldapi"];
const FX_CODES = ["USD", "SGD", "EUR", "GBP", "JPY", "AUD", "KRW", "CNY"];
const TICKER_CRYPTO = [
  { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  { id: "ethereum", symbol: "ETH", name: "Ethereum" },
  { id: "solana", symbol: "SOL", name: "Solana" },
];

/** @param {any} db @param {string} ledgerId */
function getTargets(db, ledgerId) {
  const r = /** @type {any} */ (db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = 'L:investment_targets' AND deleted_at IS NULL").get(ledgerId));
  if (!r) return {};
  try {
    const v = JSON.parse(r.value);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerWealthFeatures(router, app) {
  const { db, cfg } = app;

  // ================= Fixed assets =================

  /** @param {any} row @param {string} today @param {Map<string, any>} accounts */
  function assetOut(row, today, accounts) {
    const months = elapsedMonths(row.purchase_date, today);
    const years = months / 12;
    const purchase = Number(row.purchase_value || 0);
    let value;
    if (row.current_value !== null && row.current_value !== undefined) value = Number(row.current_value);
    else if (row.depreciation_method === "none") value = purchase;
    else if (row.depreciation_method === "straight_line") {
      if (row.useful_life_months) value = Math.max(0, Math.round(purchase * (1 - Math.min(1, months / Number(row.useful_life_months)))));
      else value = Math.max(0, Math.round(purchase * (1 - (Number(row.depreciation_rate || 0) / 100) * years)));
    } else if (row.depreciation_method === "declining") {
      value = Math.max(0, Math.round(purchase * Math.pow(1 - Number(row.depreciation_rate || 0) / 100, years)));
    } else value = purchase;
    const share = Number(row.ownership_share ?? 100);
    const family = Math.round(value * share / 100);
    const liab = row.liability_account_id ? accounts.get(row.liability_account_id) : null;
    return {
      ...row,
      purchase_value: purchase,
      ownership_share: share,
      elapsed_months: months,
      elapsed_years: roundTo(years, 4),
      value,
      family_value: family,
      liability: liab ? { id: liab.id, name: liab.name, kind: liab.kind, currency: liab.currency } : null,
    };
  }

  /** @param {string} ledgerId */
  function assetAccounts(ledgerId) {
    const rows = /** @type {any[]} */ (db.prepare("SELECT id, name, kind, currency FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL").all(ledgerId));
    return new Map(rows.map((a) => [a.id, a]));
  }

  /** @param {string} ledgerId @param {any} body @param {Partial<any>} [base] */
  function assetValues(ledgerId, body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "kind") && body.kind !== "fixed") throw badRequest("Jenis aset tidak didukung.", "kind");
    if (has(body, "name")) out.name = text(body.name, "name", { min: 1, max: 120, label: "Nama aset" });
    if (has(body, "category")) { const v = text(body.category ?? "", "category", { max: 40, label: "Kategori" }); out.category = v || "lainnya"; }
    if (has(body, "icon")) { const v = text(body.icon ?? "", "icon", { max: 40, label: "Ikon" }); out.icon = v || "box"; }
    if (has(body, "colour")) { const v = text(body.colour ?? "", "colour", { max: 20, label: "Warna" }); out.colour = v || "cat-3"; }
    if (has(body, "purchase_value")) out.purchase_value = int(body.purchase_value, "purchase_value", { min: 0, label: "Harga pembelian" });
    if (has(body, "purchase_date")) out.purchase_date = dateField(body.purchase_date, "purchase_date");
    if (has(body, "current_value")) {
      if (body.current_value === null || body.current_value === "") out.current_value = null;
      else out.current_value = int(body.current_value, "current_value", { min: 0, label: "Nilai saat ini" });
    }
    if (has(body, "depreciation_method")) {
      const m = String(body.depreciation_method ?? "");
      if (!ASSET_METHODS.includes(m)) throw badRequest("Metode penyusutan tidak dikenal.", "depreciation_method");
      out.depreciation_method = m;
    }
    if (has(body, "depreciation_rate")) out.depreciation_rate = num(body.depreciation_rate, "depreciation_rate", { min: 0, max: 100, label: "Tarif penyusutan" });
    if (has(body, "useful_life_months")) {
      if (body.useful_life_months === null || body.useful_life_months === "") out.useful_life_months = null;
      else out.useful_life_months = int(body.useful_life_months, "useful_life_months", { min: 1, max: 1200, label: "Umur manfaat" });
    }
    if (has(body, "ownership_share")) out.ownership_share = num(body.ownership_share, "ownership_share", { min: 0, max: 100, exclusiveMin: true, label: "Porsi kepemilikan" });
    if (has(body, "liability_account_id")) {
      const aid = body.liability_account_id;
      if (aid === null || aid === "") out.liability_account_id = null;
      else {
        if (typeof aid !== "string" || !liveAccount(db, ledgerId, aid)) throw badRequest("Dompet kewajiban tidak ditemukan di ruang ini.", "liability_account_id");
        out.liability_account_id = aid;
      }
    }
    if (has(body, "note")) out.note = text(body.note ?? "", "note", { max: 1000, label: "Catatan" });
    return out;
  }

  router.add("GET", "/api/assets", (/** @type {any} */ c) => {
    const ledgerId = c.ident.ledgerId;
    const today = todayFor(db, ledgerId, cfg.tz);
    const accounts = assetAccounts(ledgerId);
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM assets WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    const items = rows.map((r) => assetOut(r, today, accounts));
    const summary = {
      count: items.length,
      purchase_total: items.reduce((s, x) => s + x.purchase_value, 0),
      current_total: items.reduce((s, x) => s + x.value, 0),
      family_total: items.reduce((s, x) => s + x.family_value, 0),
    };
    sendJson(c.res, 200, { items, summary });
  });

  router.add("POST", "/api/assets", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const ledgerId = c.ident.ledgerId;
    const vals = assetValues(ledgerId, body, {
      category: "lainnya", icon: "box", colour: "cat-3", current_value: null, depreciation_method: "straight_line",
      depreciation_rate: 0, useful_life_months: null, ownership_share: 100, liability_account_id: null, note: "",
    });
    if (!vals.name) throw badRequest("Nama aset wajib diisi.", "name");
    if (vals.purchase_value === undefined) throw badRequest("Harga pembelian wajib diisi.", "purchase_value");
    if (!vals.purchase_date) throw badRequest("Tanggal pembelian wajib diisi.", "purchase_date");
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO assets (id, ledger_id, kind, name, category, icon, colour, purchase_value, purchase_date, current_value, depreciation_method, depreciation_rate, useful_life_months, ownership_share, liability_account_id, note, created_by, created_at, updated_at) VALUES (?, ?, 'fixed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, ledgerId, vals.name, vals.category, vals.icon, vals.colour, vals.purchase_value, vals.purchase_date, vals.current_value, vals.depreciation_method, vals.depreciation_rate, vals.useful_life_months, vals.ownership_share, vals.liability_account_id, vals.note, c.ident.member.id, now, now);
    const fresh = liveRow(db, "assets", ledgerId, id);
    const today = todayFor(db, ledgerId, cfg.tz);
    sendJson(c.res, 201, { ok: true, item: assetOut(fresh, today, assetAccounts(ledgerId)) });
  });

  router.add("PATCH", "/api/assets/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const existing = liveRow(db, "assets", ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Aset tidak ditemukan.");
    const body = bodyOf(await c.json());
    const merged = assetValues(ledgerId, body, {
      name: existing.name, category: existing.category, icon: existing.icon, colour: existing.colour,
      purchase_value: existing.purchase_value, purchase_date: existing.purchase_date, current_value: existing.current_value,
      depreciation_method: existing.depreciation_method, depreciation_rate: existing.depreciation_rate,
      useful_life_months: existing.useful_life_months, ownership_share: existing.ownership_share,
      liability_account_id: existing.liability_account_id, note: existing.note,
    });
    const now = nowIso();
    db.prepare(
      "UPDATE assets SET name = ?, category = ?, icon = ?, colour = ?, purchase_value = ?, purchase_date = ?, current_value = ?, depreciation_method = ?, depreciation_rate = ?, useful_life_months = ?, ownership_share = ?, liability_account_id = ?, note = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.name, merged.category, merged.icon, merged.colour, merged.purchase_value, merged.purchase_date, merged.current_value, merged.depreciation_method, merged.depreciation_rate, merged.useful_life_months, merged.ownership_share, merged.liability_account_id, merged.note, now, existing.id, ledgerId);
    const today = todayFor(db, ledgerId, cfg.tz);
    sendJson(c.res, 200, { ok: true, item: assetOut(liveRow(db, "assets", ledgerId, existing.id), today, assetAccounts(ledgerId)) });
  });

  router.add("DELETE", "/api/assets/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "assets", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Aset tidak ditemukan.");
    const now = nowIso();
    db.prepare("UPDATE assets SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });

  // ================= Investments =================

  /** @param {any} row @param {number} tradesCount */
  function investOut(row, tradesCount) {
    const qty = Number(row.quantity || 0);
    const avg = Number(row.avg_cost || 0);
    const price = row.current_price === null || row.current_price === undefined ? avg : Number(row.current_price);
    const marketValue = Math.round(qty * price);
    const costBasis = Math.round(qty * avg);
    const unrealized = marketValue - costBasis;
    return {
      ...row,
      quantity: qty,
      avg_cost: avg,
      current_price: price,
      target_pct: row.target_pct === null || row.target_pct === undefined ? null : Number(row.target_pct),
      market_value: marketValue,
      cost_basis: costBasis,
      unrealized,
      unrealized_pct: costBasis > 0 ? round2((unrealized / costBasis) * 100) : 0,
      trades_count: tradesCount,
    };
  }

  /** @param {string} ledgerId @param {string} id */
  function tradeCount(ledgerId, id) {
    const r = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM investment_trades WHERE ledger_id = ? AND investment_id = ? AND deleted_at IS NULL").get(ledgerId, id));
    return Number(r ? r.n : 0);
  }

  /** @param {string} ledgerId @param {any} inv */
  function invOutFromDb(ledgerId, inv) {
    return investOut(inv, tradeCount(ledgerId, inv.id));
  }

  /** @param {string} ledgerId @param {any} body @param {Partial<any>} [base] */
  function investValues(ledgerId, body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "type")) {
      if (!INV_TYPES.includes(body.type)) throw badRequest("Jenis investasi tidak dikenal.", "type");
      out.type = body.type;
    }
    if (has(body, "symbol")) out.symbol = text(body.symbol, "symbol", { min: 1, max: 40, label: "Simbol" });
    if (has(body, "name")) out.name = text(body.name, "name", { min: 1, max: 120, label: "Nama" });
    if (has(body, "unit")) { const v = text(body.unit ?? "", "unit", { max: 20, label: "Satuan" }); out.unit = v || "unit"; }
    if (has(body, "price_source")) {
      if (!PRICE_SOURCES.includes(body.price_source)) throw badRequest("Sumber harga tidak dikenal.", "price_source");
      out.price_source = body.price_source;
    }
    if (has(body, "quantity")) out.quantity = num(body.quantity, "quantity", { min: 0, exclusiveMin: true, label: "Jumlah" });
    if (has(body, "avg_cost")) out.avg_cost = num(body.avg_cost, "avg_cost", { min: 0, label: "Harga rata-rata" });
    if (has(body, "current_price")) {
      if (body.current_price === null || body.current_price === "") out.current_price = null;
      else out.current_price = num(body.current_price, "current_price", { min: 0, label: "Harga saat ini" });
    }
    if (has(body, "target_pct")) {
      if (body.target_pct === null || body.target_pct === "") out.target_pct = null;
      else out.target_pct = num(body.target_pct, "target_pct", { min: 0, max: 100, label: "Target alokasi" });
    }
    if (has(body, "account_id")) {
      const aid = body.account_id;
      if (aid === null || aid === "") out.account_id = null;
      else {
        if (typeof aid !== "string" || !liveAccount(db, ledgerId, aid)) throw badRequest("Dompet tidak ditemukan di ruang ini.", "account_id");
        out.account_id = aid;
      }
    }
    if (has(body, "note")) out.note = text(body.note ?? "", "note", { max: 500, label: "Catatan" });
    return out;
  }

  router.add("GET", "/api/investments", (/** @type {any} */ c) => {
    const ledgerId = c.ident.ledgerId;
    const today = todayFor(db, ledgerId, cfg.tz);
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM investments WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    const counts = new Map(/** @type {any[]} */ (db.prepare("SELECT investment_id, COUNT(*) AS n FROM investment_trades WHERE ledger_id = ? AND deleted_at IS NULL GROUP BY investment_id").all(ledgerId)).map((r) => [r.investment_id, Number(r.n)]));
    const items = rows.map((r) => investOut(r, counts.get(r.id) || 0));
    const marketValue = items.reduce((s, x) => s + x.market_value, 0);
    const costBasis = items.reduce((s, x) => s + x.cost_basis, 0);
    /** @type {Record<string, {pct: number, value: number}>} */
    const byType = {};
    for (const it of items) {
      if (!byType[it.type]) byType[it.type] = { pct: 0, value: 0 };
      byType[it.type].value += it.market_value;
    }
    for (const k of Object.keys(byType)) byType[k].pct = marketValue > 0 ? round2((byType[k].value / marketValue) * 100) : 0;
    const month = today.slice(0, 7);
    const divRow = /** @type {any} */ (db.prepare("SELECT COALESCE(SUM(amount), 0) AS m, (SELECT COALESCE(SUM(amount), 0) FROM investment_trades WHERE ledger_id = ? AND kind = 'dividend' AND deleted_at IS NULL) AS total FROM investment_trades WHERE ledger_id = ? AND kind = 'dividend' AND deleted_at IS NULL AND substr(date, 1, 7) = ?").get(ledgerId, ledgerId, month));
    sendJson(c.res, 200, {
      items,
      summary: {
        market_value: marketValue,
        cost_basis: costBasis,
        unrealized: marketValue - costBasis,
        by_type: byType,
        monthly_dividends: Number(divRow ? divRow.m : 0),
        total_dividends: Number(divRow ? divRow.total : 0),
      },
      targets: getTargets(db, ledgerId),
    });
  });

  router.add("POST", "/api/investments", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const ledgerId = c.ident.ledgerId;
    const vals = investValues(ledgerId, body, { unit: "unit", price_source: "manual", current_price: null, target_pct: null, account_id: null, note: "" });
    for (const k of ["type", "symbol", "name", "quantity", "avg_cost"]) {
      if (vals[k] === undefined) throw badRequest("Kolom " + k + " wajib diisi.", k);
    }
    const buyDate = has(body, "buy_date") ? dateField(body.buy_date, "buy_date") : null;
    if (!buyDate) throw badRequest("Tanggal beli wajib diisi.", "buy_date");
    const id = uuidv7();
    const now = nowIso();
    const qty = roundTo(vals.quantity, 8);
    const avg = roundTo(vals.avg_cost, 8);
    withTx(db, () => {
      db.prepare(
        "INSERT INTO investments (id, ledger_id, type, symbol, name, unit, price_source, quantity, avg_cost, current_price, price_updated_at, target_pct, account_id, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)"
      ).run(id, ledgerId, vals.type, vals.symbol, vals.name, vals.unit, vals.price_source, qty, avg, vals.current_price, vals.target_pct, vals.account_id, vals.note, c.ident.member.id, now, now);
      db.prepare(
        "INSERT INTO investment_trades (id, ledger_id, investment_id, kind, date, quantity, price, amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, 'buy', ?, ?, ?, ?, 'Pembelian awal', ?, ?, ?)"
      ).run(uuidv7(), ledgerId, id, buyDate, qty, avg, Math.round(qty * avg), c.ident.member.id, now, now);
    });
    const fresh = liveInvestment(db, ledgerId, id);
    sendJson(c.res, 201, { ok: true, investment: invOutFromDb(ledgerId, fresh) });
  });

  router.add("PATCH", "/api/investments/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const existing = liveInvestment(db, ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Investasi tidak ditemukan.");
    const body = bodyOf(await c.json());
    const merged = investValues(ledgerId, body, {
      name: existing.name, symbol: existing.symbol, unit: existing.unit, price_source: existing.price_source,
      current_price: existing.current_price, target_pct: existing.target_pct, account_id: existing.account_id, note: existing.note,
    });
    const now = nowIso();
    db.prepare(
      "UPDATE investments SET name = ?, symbol = ?, unit = ?, price_source = ?, current_price = ?, target_pct = ?, account_id = ?, note = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.name, merged.symbol, merged.unit, merged.price_source, merged.current_price, merged.target_pct, merged.account_id, merged.note, now, existing.id, ledgerId);
    sendJson(c.res, 200, { ok: true, investment: invOutFromDb(ledgerId, liveInvestment(db, ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/investments/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const existing = liveInvestment(db, ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Investasi tidak ditemukan.");
    const now = nowIso();
    withTx(db, () => {
      db.prepare("UPDATE investments SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, ledgerId);
      db.prepare("UPDATE investment_trades SET deleted_at = ?, updated_at = ? WHERE investment_id = ? AND ledger_id = ? AND deleted_at IS NULL").run(now, now, existing.id, ledgerId);
    });
    sendJson(c.res, 200, { ok: true });
  });

  // ---- Trades ----
  /** @param {any} r */
  function tradeOut(r) {
    return {
      id: r.id, investment_id: r.investment_id, kind: r.kind, date: r.date,
      quantity: Number(r.quantity || 0), price: Number(r.price || 0), amount: Number(r.amount || 0),
      note: r.note || "", created_at: r.created_at, updated_at: r.updated_at,
    };
  }

  router.add("GET", "/api/investments/:id/trades", (/** @type {any} */ c) => {
    const ledgerId = c.ident.ledgerId;
    const inv = liveInvestment(db, ledgerId, c.params.id);
    if (!inv) throw new ApiError(404, "not_found", "Investasi tidak ditemukan.");
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM investment_trades WHERE ledger_id = ? AND investment_id = ? AND deleted_at IS NULL ORDER BY date DESC, created_at DESC, id DESC").all(ledgerId, inv.id));
    sendJson(c.res, 200, { items: rows.map(tradeOut) });
  });

  router.add("POST", "/api/investments/:id/trades", async (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const inv = liveInvestment(db, ledgerId, c.params.id);
    if (!inv) throw new ApiError(404, "not_found", "Investasi tidak ditemukan.");
    const body = bodyOf(await c.json());
    const kind = body.kind;
    if (kind !== "buy" && kind !== "sell" && kind !== "dividend") throw badRequest("Pilih Beli (buy), Jual (sell), atau Dividen (dividend).", "kind");
    const date = dateField(body.date, "date");
    const note = has(body, "note") && body.note !== null ? text(body.note, "note", { max: 500, label: "Catatan" }) : "";
    const oldQty = Number(inv.quantity || 0);
    const oldAvg = Number(inv.avg_cost || 0);
    let newQty = oldQty;
    let newAvg = oldAvg;
    let qty = 0;
    let price = 0;
    let amount = 0;
    if (kind === "buy") {
      qty = roundTo(num(body.quantity, "quantity", { min: 0, exclusiveMin: true, label: "Jumlah" }), 8);
      price = num(body.price, "price", { min: 0, label: "Harga" });
      amount = Math.round(qty * price);
      newQty = roundTo(oldQty + qty, 8);
      newAvg = roundTo(newQty > 0 ? (oldQty * oldAvg + qty * price) / newQty : price, 8);
    } else if (kind === "sell") {
      qty = roundTo(num(body.quantity, "quantity", { min: 0, exclusiveMin: true, label: "Jumlah" }), 8);
      price = num(body.price, "price", { min: 0, label: "Harga" });
      if (qty > oldQty + 1e-9) throw badRequest("Jumlah jual melebihi kepemilikan.", "quantity");
      amount = Math.round(qty * price);
      newQty = oldQty - qty;
      if (newQty < 1e-9) newQty = 0;
      newQty = roundTo(newQty, 8);
    } else {
      qty = has(body, "quantity") && body.quantity !== null ? num(body.quantity, "quantity", { min: 0, label: "Jumlah" }) : 0;
      price = has(body, "price") && body.price !== null ? num(body.price, "price", { min: 0, label: "Harga" }) : 0;
      amount = int(body.amount, "amount", { min: 1, label: "Dividen" });
    }
    const now = nowIso();
    const tradeId = uuidv7();
    withTx(db, () => {
      db.prepare(
        "INSERT INTO investment_trades (id, ledger_id, investment_id, kind, date, quantity, price, amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(tradeId, ledgerId, inv.id, kind, date, qty, price, amount, note, c.ident.member.id, now, now);
      db.prepare("UPDATE investments SET quantity = ?, avg_cost = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(newQty, newAvg, now, inv.id, ledgerId);
    });
    const trade = liveRow(db, "investment_trades", ledgerId, tradeId);
    sendJson(c.res, 201, { ok: true, investment: invOutFromDb(ledgerId, liveInvestment(db, ledgerId, inv.id)), trade: tradeOut(trade) });
  });

  // ---- Allocation targets ----
  router.add("PUT", "/api/investments/targets", async (/** @type {any} */ c) => {
    requireWriter(c);
    const body = bodyOf(await c.json());
    const raw = body.targets;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw badRequest("Targets harus berupa objek.", "targets");
    /** @type {Record<string, number>} */
    const targets = {};
    let sum = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (!INV_TYPES.includes(k)) throw badRequest("Jenis investasi tidak dikenal: " + k + ".", "targets");
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) throw badRequest("Masukkan target alokasi antara 0% dan 100%.", "targets");
      targets[k] = v;
      sum += v;
    }
    if (sum > 100 + 1e-9) throw badRequest("Total target alokasi maksimal 100%.", "targets");
    const ledgerId = c.ident.ledgerId;
    const now = nowIso();
    const id = "L:investment_targets";
    withTx(db, () => {
      const existing = getRaw(db, "settings", ledgerId, id);
      if (existing) updateRow(db, "settings", ledgerId, id, { member_id: null, key: "investment_targets", value: targets }, c.ident.member.id, now);
      else insertRow(db, "settings", ledgerId, id, { member_id: null, key: "investment_targets", value: targets }, c.ident.member.id, now);
    });
    sendJson(c.res, 200, { targets });
  });

  // ================= DCA plans =================

  /** @param {any} row */
  function dcaOut(row) {
    return {
      id: row.id, investment_id: row.investment_id ?? null,
      investment_name: row.investment_name ?? null, investment_symbol: row.investment_symbol ?? null,
      name: row.name, amount: Number(row.amount || 0), frequency: row.frequency,
      day_of_month: row.day_of_month === null || row.day_of_month === undefined ? null : Number(row.day_of_month),
      weekday: row.weekday === null || row.weekday === undefined ? null : Number(row.weekday),
      active: !!row.active, note: row.note || "", created_at: row.created_at, updated_at: row.updated_at,
    };
  }
  /** @param {string} ledgerId @param {string} id */
  function dcaRow(ledgerId, id) {
    return /** @type {any} */ (db.prepare(
      "SELECT d.*, i.name AS investment_name, i.symbol AS investment_symbol FROM dca_plans d " +
      "LEFT JOIN investments i ON i.id = d.investment_id AND i.ledger_id = d.ledger_id AND i.deleted_at IS NULL " +
      "WHERE d.id = ? AND d.ledger_id = ?"
    ).get(id, ledgerId));
  }
  /** @param {string} ledgerId @param {any} body @param {Partial<any>} [base] */
  function dcaValues(ledgerId, body, base = {}) {
    /** @type {Record<string, any>} */
    const out = { ...base };
    if (has(body, "investment_id")) {
      const iid = body.investment_id;
      if (iid === null || iid === "") out.investment_id = null;
      else {
        if (typeof iid !== "string" || !liveInvestment(db, ledgerId, iid)) throw badRequest("Investasi tidak ditemukan di ruang ini.", "investment_id");
        out.investment_id = iid;
      }
    }
    if (has(body, "name")) out.name = text(body.name, "name", { min: 1, max: 120, label: "Nama rencana" });
    if (has(body, "amount")) out.amount = int(body.amount, "amount", { min: 1, label: "Nominal" });
    if (has(body, "frequency")) {
      if (body.frequency !== "weekly" && body.frequency !== "monthly") throw badRequest("Pilih Mingguan (weekly) atau Bulanan (monthly).", "frequency");
      out.frequency = body.frequency;
    }
    if (has(body, "day_of_month")) {
      if (body.day_of_month === null || body.day_of_month === "") out.day_of_month = null;
      else out.day_of_month = int(body.day_of_month, "day_of_month", { min: 1, max: 31, label: "Tanggal" });
    }
    if (has(body, "weekday")) {
      if (body.weekday === null || body.weekday === "") out.weekday = null;
      else out.weekday = int(body.weekday, "weekday", { min: 1, max: 7, label: "Hari" });
    }
    if (has(body, "active")) out.active = bool(body.active, "active", "Status aktif") ? 1 : 0;
    if (has(body, "note")) out.note = text(body.note ?? "", "note", { max: 300, label: "Catatan" });
    return out;
  }

  router.add("GET", "/api/dca", (/** @type {any} */ c) => {
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT d.*, i.name AS investment_name, i.symbol AS investment_symbol FROM dca_plans d " +
      "LEFT JOIN investments i ON i.id = d.investment_id AND i.ledger_id = d.ledger_id AND i.deleted_at IS NULL " +
      "WHERE d.ledger_id = ? AND d.deleted_at IS NULL ORDER BY d.created_at DESC, d.id DESC"
    ).all(c.ident.ledgerId));
    sendJson(c.res, 200, { items: rows.map(dcaOut) });
  });

  router.add("POST", "/api/dca", async (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const body = bodyOf(await c.json());
    const vals = dcaValues(ledgerId, body, { investment_id: null, day_of_month: null, weekday: null, active: 1, note: "" });
    for (const k of ["name", "amount", "frequency"]) {
      if (vals[k] === undefined) throw badRequest("Kolom " + k + " wajib diisi.", k);
    }
    const id = uuidv7();
    const now = nowIso();
    db.prepare(
      "INSERT INTO dca_plans (id, ledger_id, investment_id, name, amount, frequency, day_of_month, weekday, active, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(id, ledgerId, vals.investment_id, vals.name, vals.amount, vals.frequency, vals.day_of_month, vals.weekday, vals.active, vals.note, c.ident.member.id, now, now);
    sendJson(c.res, 201, { ok: true, item: dcaOut(dcaRow(ledgerId, id)) });
  });

  router.add("PATCH", "/api/dca/:id", async (/** @type {any} */ c) => {
    requireWriter(c);
    const ledgerId = c.ident.ledgerId;
    const existing = liveRow(db, "dca_plans", ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Rencana DCA tidak ditemukan.");
    const body = bodyOf(await c.json());
    const merged = dcaValues(ledgerId, body, {
      investment_id: existing.investment_id, name: existing.name, amount: existing.amount, frequency: existing.frequency,
      day_of_month: existing.day_of_month, weekday: existing.weekday, active: existing.active, note: existing.note,
    });
    const now = nowIso();
    db.prepare(
      "UPDATE dca_plans SET investment_id = ?, name = ?, amount = ?, frequency = ?, day_of_month = ?, weekday = ?, active = ?, note = ?, updated_at = ? WHERE id = ? AND ledger_id = ? AND deleted_at IS NULL"
    ).run(merged.investment_id, merged.name, merged.amount, merged.frequency, merged.day_of_month, merged.weekday, merged.active, merged.note, now, existing.id, ledgerId);
    sendJson(c.res, 200, { ok: true, item: dcaOut(dcaRow(ledgerId, existing.id)) });
  });

  router.add("DELETE", "/api/dca/:id", (/** @type {any} */ c) => {
    requireWriter(c);
    const existing = liveRow(db, "dca_plans", c.ident.ledgerId, c.params.id);
    if (!existing) throw new ApiError(404, "not_found", "Rencana DCA tidak ditemukan.");
    const now = nowIso();
    db.prepare("UPDATE dca_plans SET deleted_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(now, now, existing.id, c.ident.ledgerId);
    sendJson(c.res, 200, { ok: true });
  });

  // ================= Market: refresh + ticker =================

  /** @param {any} db2 @param {string} ledgerId @param {string[] | null} codes */
  function latestRates(db2, ledgerId, codes) {
    const rows = ledgerRates(db2, ledgerId, codes ? { codes } : {});
    const map = new Map();
    for (const r of rows) {
      const cur = map.get(r.code);
      if (!cur || r.date > cur.date || (r.date === cur.date && r.source === "manual" && cur.source !== "manual")) map.set(r.code, r);
    }
    return map;
  }

  /** @param {number} timeoutMs */
  async function erApiUsdIdr(timeoutMs) {
    try {
      const j = await fetchJson("https://open.er-api.com/v6/latest/USD", { timeoutMs });
      const rate = Number(j && j.rates && j.rates.IDR);
      return Number.isFinite(rate) && rate > 0 ? rate : null;
    } catch { return null; }
  }

  async function fetchGoldUsdOz(metal) {
    const j = await fetchJson("https://api.gold-api.com/price/" + metal, { timeoutMs: 8000 });
    const p = Number(j && j.price);
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad price");
    return p;
  }

  async function fetchCryptoIdr(id) {
    const j = await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=" + encodeURIComponent(id) + "&vs_currencies=idr", { timeoutMs: 8000 });
    const p = Number(j && j[id] && j[id].idr);
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad price");
    return p;
  }

  async function fetchYahooPrice(symbol) {
    const j = await fetchJson("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(symbol) + "?range=1d&interval=1d", { timeoutMs: 8000 });
    const r = j && j.chart && Array.isArray(j.chart.result) ? j.chart.result[0] : null;
    let p = Number(r && r.meta && r.meta.regularMarketPrice);
    if ((!Number.isFinite(p) || p <= 0) && r && r.indicators && Array.isArray(r.indicators.quote)) {
      const closes = (r.indicators.quote[0] && r.indicators.quote[0].close) || [];
      for (let i = closes.length - 1; i >= 0; i--) {
        const c = Number(closes[i]);
        if (Number.isFinite(c) && c > 0) { p = c; break; }
      }
    }
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad price");
    return p;
  }

  router.add("POST", "/api/market/refresh", async (/** @type {any} */ c) => {
    requireWriter(c);
    app.limiter.consume("market-refresh:" + c.ident.user.id, 10, 10 * 60 * 1000);
    const ledgerId = c.ident.ledgerId;
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM investments WHERE ledger_id = ? AND deleted_at IS NULL AND price_source <> 'manual' ORDER BY created_at ASC").all(ledgerId));
    if (!rows.length) return sendJson(c.res, 200, { updated: 0, failed: 0, items: [] });
    /** @type {Map<string, Promise<any>>} */
    const memo = new Map();
    /** @param {string} key @param {() => Promise<any>} fn */
    const once = (key, fn) => { if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); };
    const usdP = once("usd", async () => {
      const map = latestRates(db, ledgerId, ["USD"]);
      const row = map.get("USD");
      if (row) return Number(row.rate);
      return await erApiUsdIdr(8000);
    });
    /** @param {string} metal */
    const metalP = (metal) => once("metal:" + metal, () => fetchGoldUsdOz(metal));
    /** @param {any} inv */
    async function priceFor(inv) {
      if (inv.type === "gold" || inv.type === "silver") {
        const metal = inv.type === "gold" ? "XAU" : "XAG";
        const [oz, usd] = await Promise.all([metalP(metal), usdP]);
        if (!usd) throw new Error("no usd rate");
        return round2((oz / 31.1034768) * usd);
      }
      if (inv.type === "crypto") return await fetchCryptoIdr(inv.symbol);
      if (inv.type === "stock" || inv.type === "etf" || inv.type === "mutual_fund") return await fetchYahooPrice(inv.symbol);
      throw new Error("unsupported type");
    }
    const results = await Promise.all(rows.map(async (inv) => {
      try { return { inv, ok: true, price: await priceFor(inv) }; }
      catch { return { inv, ok: false }; }
    }));
    let updated = 0, failed = 0;
    const items = [];
    const now = nowIso();
    for (const res of results) {
      const { inv } = res;
      if (res.ok && Number.isFinite(res.price) && res.price > 0) {
        const price = roundTo(res.price, 8);
        withTx(db, () => {
          db.prepare("UPDATE investments SET current_price = ?, price_updated_at = ?, updated_at = ? WHERE id = ? AND ledger_id = ?").run(price, now, now, inv.id, ledgerId);
          writeCache(db, "inv:" + inv.id, { price, at: now }, now);
        });
        updated++;
        items.push({ id: inv.id, type: inv.type, symbol: inv.symbol, price_source: inv.price_source, ok: true, price });
      } else {
        failed++;
        items.push({ id: inv.id, type: inv.type, symbol: inv.symbol, price_source: inv.price_source, ok: false, error: "Gagal mengambil harga." });
      }
    }
    sendJson(c.res, 200, { updated, failed, items });
  });

  router.add("GET", "/api/market/ticker", async (/** @type {any} */ c) => {
    const ledgerId = c.ident.ledgerId;
    const cached = readCache(db, "ticker");
    const nowMs = Date.now();
    const TTL = 5 * 60 * 1000;
    if (cached && cached.value && typeof cached.value === "object" && !Array.isArray(cached.value)) {
      const at = Date.parse(cached.fetched_at);
      if (Number.isFinite(at) && nowMs - at < TTL && nowMs - at >= -60000) {
        return sendJson(c.res, 200, cached.value);
      }
    }
    const stale = cached && cached.value && typeof cached.value === "object" && !Array.isArray(cached.value) ? cached.value : null;
    app.limiter.consume("market-ticker:" + c.ident.user.id, 30, 10 * 60 * 1000);
    const fxMap = latestRates(db, ledgerId, FX_CODES);
    const fx = FX_CODES.filter((code) => fxMap.has(code)).map((code) => {
      const r = fxMap.get(code);
      return { code, rate: Number(r.rate), source: r.source };
    });
    const usdFromFx = fxMap.has("USD") ? Number(fxMap.get("USD").rate) : null;
    const usdP = usdFromFx !== null && Number.isFinite(usdFromFx) && usdFromFx > 0
      ? Promise.resolve(usdFromFx)
      : erApiUsdIdr(6000);
    const cryptoP = (async () => {
      try {
        const ids = TICKER_CRYPTO.map((x) => x.id).join(",");
        const j = await fetchJson("https://api.coingecko.com/api/v3/simple/price?ids=" + ids + "&vs_currencies=idr&include_24hr_change=true", { timeoutMs: 6000 });
        const out = [];
        for (const meta of TICKER_CRYPTO) {
          const d = j && j[meta.id];
          if (!d) continue;
          const price = Number(d.idr);
          if (!Number.isFinite(price)) continue;
          const ch = Number(d.idr_24h_change);
          out.push({ id: meta.id, symbol: meta.symbol, name: meta.name, price_idr: round2(price), change_24h: Number.isFinite(ch) ? round2(ch) : null });
        }
        return out.length ? out : null;
      } catch { return null; }
    })();
    const metalP = async (/** @type {string} */ metal) => {
      try {
        const j = await fetchJson("https://api.gold-api.com/price/" + metal, { timeoutMs: 6000 });
        const p = Number(j && j.price);
        return Number.isFinite(p) && p > 0 ? p : null;
      } catch { return null; }
    };
    const fngP = (async () => {
      try {
        const j = await fetchJson("https://api.alternative.me/fng/?limit=1", { timeoutMs: 6000 });
        const d = j && Array.isArray(j.data) ? j.data[0] : null;
        if (!d) return null;
        const val = Number(d.value);
        if (!Number.isFinite(val)) return null;
        return { value: Math.round(val), label: String(d.value_classification || "") };
      } catch { return null; }
    })();
    const [crypto, xau, xag, fng, usd] = await Promise.all([cryptoP, metalP("XAU"), metalP("XAG"), fngP, usdP.catch(() => null)]);
    const liveAny = crypto !== null || xau !== null || xag !== null || fng !== null;
    if (!liveAny && stale) return sendJson(c.res, 200, stale);
    const prev = stale || {};
    const now = nowIso();
    const out = {
      updated_at: liveAny ? now : (prev.updated_at || now),
      fx: fx.length ? fx : (Array.isArray(prev.fx) ? prev.fx : []),
      crypto: crypto !== null ? crypto : (Array.isArray(prev.crypto) ? prev.crypto : []),
      gold_idr_per_gram: xau !== null && usd ? round2((xau / 31.1034768) * usd) : (prev.gold_idr_per_gram ?? null),
      silver_idr_per_gram: xag !== null && usd ? round2((xag / 31.1034768) * usd) : (prev.silver_idr_per_gram ?? null),
      fear_greed: fng !== null ? fng : (prev.fear_greed ?? null),
    };
    if (liveAny) writeCache(db, "ticker", out, now);
    sendJson(c.res, 200, out);
  });
}
