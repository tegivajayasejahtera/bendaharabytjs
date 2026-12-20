// @ts-check
import { badRequest } from "../http/errors.js";
import { sendBuffer } from "../http/respond.js";
import { buildRows } from "../export/rows.js";
import { toCsv } from "../export/csv.js";
import { toXlsx } from "../export/xlsx.js";
import { EXPORT_MODULES, MODULE_META, buildModule, buildAllModules } from "../export/modules.js";
import { toModuleXlsx, toAllXlsx } from "../export/workbook.js";
import { loadLedger, todayFor } from "./data.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {URLSearchParams} q @param {string} k */
function dateParam(q, k) {
  const v = q.get(k);
  if (v === null || v === "") return null;
  if (!DATE_RE.test(v) || Number.isNaN(Date.parse(v))) throw badRequest(k + " harus YYYY-MM-DD.", k);
  return v;
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerExport(router, app) {
  const { db, cfg } = app;

  /** @param {URLSearchParams} q @returns {string | null} */
  function moduleParam(q) {
    const v = q.get("module");
    if (v === null || v === "") return null;
    if (!EXPORT_MODULES.includes(v)) throw badRequest("Modul ekspor tidak dikenal.", "module");
    return v;
  }

  /** @param {any} c */
  function moduleCtx(c) {
    return {
      ledgerId: c.ident.ledgerId,
      memberId: c.ident.member.id,
      userId: c.ident.user.id,
      ledger: c.ident.ledger,
      today: todayFor(db, c.ident.ledgerId, cfg.tz),
    };
  }

  /** @param {URLSearchParams} q @param {boolean} withDates */
  function rangeOf(q, withDates) {
    if (!withDates) return { from: null, to: null };
    const from = dateParam(q, "from");
    const to = dateParam(q, "to");
    if (from && to && from > to) throw badRequest("from tidak boleh setelah to.", "from");
    return { from, to };
  }

  /** @param {any[]} rows @param {string | null} from @param {string | null} to */
  function txLabel(rows, from, to) {
    const first = rows[0] && rows[0].tanggal;
    const last = rows.length && rows[rows.length - 1] && rows[rows.length - 1].tanggal;
    return (from || first || "semua") + "_" + (to || last || "semua");
  }

  /** @param {any} c */
  function prepare(c) {
    const from = dateParam(c.query, "from");
    const to = dateParam(c.query, "to");
    if (from && to && from > to) throw badRequest("from tidak boleh setelah to.", "from");
    const built = buildRows(db, c.ident.ledgerId, { from, to });
    const label = (from || (built.rows[0] && built.rows[0].tanggal) || "semua") + "_" + (to || (built.rows.length && built.rows[built.rows.length - 1].tanggal) || "semua");
    return { built, label };
  }

  // #19
  router.add("GET", "/api/export.csv", (/** @type {any} */ c) => {
    const mod = moduleParam(c.query);
    if (mod) {
      const range = rangeOf(c.query, mod === "transactions");
      const built = buildModule(db, moduleCtx(c), mod, range);
      const label = mod === "transactions" ? txLabel(built.rows, range.from, range.to) : moduleCtx(c).today;
      sendBuffer(c.res, 200, toCsv(built.rows, built.columns), "text/csv; charset=utf-8", {
        "Content-Disposition": 'attachment; filename="bendahara-' + MODULE_META[mod].file + '-' + label + '.csv"', "Cache-Control": "no-store",
      });
      return;
    }
    const { built, label } = prepare(c);
    sendBuffer(c.res, 200, toCsv(built.rows), "text/csv; charset=utf-8", {
      "Content-Disposition": 'attachment; filename="bendahara-transaksi-' + label + '.csv"', "Cache-Control": "no-store",
    });
  });

  // #20
  router.add("GET", "/api/export.xlsx", async (/** @type {any} */ c) => {
    const mod = moduleParam(c.query);
    if (mod) {
      const range = rangeOf(c.query, mod === "transactions");
      const built = buildModule(db, moduleCtx(c), mod, range);
      const label = mod === "transactions" ? txLabel(built.rows, range.from, range.to) : moduleCtx(c).today;
      const buf = await toModuleXlsx(built);
      sendBuffer(c.res, 200, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", {
        "Content-Disposition": 'attachment; filename="bendahara-' + MODULE_META[mod].file + '-' + label + '.xlsx"', "Cache-Control": "no-store",
      });
      return;
    }
    const { built, label } = prepare(c);
    const data = loadLedger(db, c.ident.ledgerId);
    const buf = await toXlsx({ rows: built.rows, tx: built.tx, data, today: todayFor(db, c.ident.ledgerId, cfg.tz) });
    sendBuffer(c.res, 200, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", {
      "Content-Disposition": 'attachment; filename="bendahara-transaksi-' + label + '.xlsx"', "Cache-Control": "no-store",
    });
  });

  // Full backup: one multi-sheet workbook covering every data module (space-scoped, visibility-aware).
  router.add("GET", "/api/export/all.xlsx", async (/** @type {any} */ c) => {
    const range = rangeOf(c.query, true);
    const ctx = moduleCtx(c);
    const modules = buildAllModules(db, ctx, range);
    const buf = await toAllXlsx(modules);
    sendBuffer(c.res, 200, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", {
      "Content-Disposition": 'attachment; filename="bendahara-semua-' + ctx.today + '.xlsx"', "Cache-Control": "no-store",
    });
  });
}
