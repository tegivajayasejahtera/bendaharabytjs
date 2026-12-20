// @ts-check
import { registerReceipts } from "./receipts.js";
import { registerReports } from "./reports.js";
import { registerRates } from "./rates.js";
import { registerExport } from "./export.js";
import { registerBackup } from "./backup.js";

/**
 * Registers the M2 endpoints (receipts, reports, rates, export, backup). Must run before the generic
 * entity routes so the specific paths win.
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerExtras(router, app) {
  registerReceipts(router, app);
  registerReports(router, app);
  registerRates(router, app);
  registerExport(router, app);
  registerBackup(router, app);
}
