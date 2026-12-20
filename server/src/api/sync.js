// @ts-check
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { applyOps, MAX_OPS } from "../sync/push.js";
import { pullChanges } from "../sync/pull.js";
import { nowIso } from "../db/store.js";
import { sxFor } from "../sx.js";

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerSync(router, app) {
  router.add("GET", "/api/sync/pull", (/** @type {any} */ c) => {
    const sinceRaw = c.query.get("since");
    const since = sinceRaw === null ? 0 : Number(sinceRaw);
    if (!Number.isInteger(since) || since < 0) throw badRequest("since harus bilangan bulat >= 0.", "since");
    const limRaw = c.query.get("limit");
    const limit = limRaw === null ? 1000 : Number(limRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw badRequest("limit harus 1–5000.", "limit");
    sendJson(c.res, 200, pullChanges(sxFor(app, c.ident), since, limit));
  });

  router.add("POST", "/api/sync/push", async (/** @type {any} */ c) => {
    const body = await c.json();
    if (!body || !Array.isArray(body.ops)) throw badRequest("ops harus berupa daftar.", "ops");
    if (body.ops.length > MAX_OPS) throw new ApiError(400, "bad_request", "Maksimal " + MAX_OPS + " operasi per kiriman.", { field: "ops" });
    if (c.ident.member.role === "viewer") throw new ApiError(403, "read_only");
    const sx = sxFor(app, c.ident);
    const { results, conflicts } = applyOps(sx, body.ops);
    c.log.ops = body.ops.length;
    c.log.conflicts = conflicts;
    sendJson(c.res, 200, { results, server_time: nowIso() });
  });
}
