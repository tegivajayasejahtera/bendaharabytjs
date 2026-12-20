// @ts-check
// Registers all v3 REST feature groups (couple, business, wealth, capture, gamification).
import { registerCoupleFeatures } from "./couple.js";
import { registerBusinessFeatures } from "./business.js";
import { registerWealthFeatures } from "./wealth.js";
import { registerCaptureFeatures } from "./capture.js";
import { registerGamification } from "./gamification.js";

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerFeatureRoutes(router, app) {
  registerCoupleFeatures(router, app);
  registerBusinessFeatures(router, app);
  registerWealthFeatures(router, app);
  registerCaptureFeatures(router, app);
  registerGamification(router, app);
}
