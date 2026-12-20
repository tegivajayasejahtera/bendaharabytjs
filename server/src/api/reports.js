// @ts-check
import { badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { loadLedger, todayFor } from "./data.js";
import { monthReport } from "../domain/report.js";
import { netWorthSeries } from "../domain/balance.js";

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerReports(router, app) {
  const { db, cfg } = app;

  // #13
  router.add("GET", "/api/reports/month", (/** @type {any} */ c) => {
    const month = c.query.get("month");
    if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw badRequest("month harus YYYY-MM.", "month");
    const today = todayFor(db, c.ident.ledgerId, cfg.tz);
    sendJson(c.res, 200, monthReport(loadLedger(db, c.ident.ledgerId), month, today));
  });

  // #14
  router.add("GET", "/api/reports/networth", (/** @type {any} */ c) => {
    const raw = c.query.get("months");
    const months = raw === null ? 12 : Number(raw);
    if (!Number.isInteger(months) || months < 1 || months > 60) throw badRequest("months harus 1–60.", "months");
    const today = todayFor(db, c.ident.ledgerId, cfg.tz);
    const d = loadLedger(db, c.ident.ledgerId);
    sendJson(c.res, 200, { points: netWorthSeries(d.accounts, d.txs, d.rates, today, months) });
  });
}
