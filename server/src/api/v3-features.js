// @ts-check
// v3 feature routes (couple extras, approvals, business P&L, assets/investments, imports, scan, gamification).
// Route implementations live under server/src/v3/features/; Lead mounts this module in app.js.
import { registerFeatureRoutes } from "../v3/features/index.js";

/** @param {import("../http/router.js").Router} router @param {any} app */
export function registerV3Features(router, app) {
  registerFeatureRoutes(router, app);
}
