// @ts-check
import { todayFor } from "./api/data.js";

/**
 * Build the per-request context the sync engine needs.
 * @param {{db: import("node:sqlite").DatabaseSync, cfg: import("./config.js").Config}} app
 * @param {{ledgerId: string, member: {id: string, role: string}}} ident
 * @returns {import("./sync/rules.js").Sx}
 */
export function sxFor(app, ident) {
  return {
    db: app.db,
    ledgerId: ident.ledgerId,
    userId: ident.user?.id,
    member: { id: ident.member.id, role: ident.member.role },
    today: todayFor(app.db, ident.ledgerId, app.cfg.tz),
  };
}
