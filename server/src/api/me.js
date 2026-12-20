// @ts-check
import { sendJson } from "../http/respond.js";
import { todayFor } from "./data.js";
import { nowIso, getRaw } from "../db/store.js";
import { listSpaces, ledgerPublic, spaceSummary, isInstanceAdmin } from "../v3/spaces.js";
import { ensurePersonalSpace } from "../v3/spaces.js";

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerMe(router, app) {
  router.add("GET", "/api/me", (/** @type {any} */ c) => {
    const { db, cfg } = app;
    const { user, member, ledgerId, ledger, orgPinRequired } = c.ident;
    const spaces = listSpaces(db, user.id);
    const userRow = c.userRow;
    const pinEnabled = !!userRow.pin_hash;
    const pinLocked = !!c.pinLocked;
    const ledgerInfo = ledgerPublic(ledger);
    let activeSpace = spaces.find((s) => s.id === ledgerId);
    if (!activeSpace) activeSpace = spaceSummary(db, { role: member.role }, ledger, user.id);
    sendJson(c.res, 200, {
      user: { id: user.id, email: user.email, username: user.email, display_name: user.displayName },
      member: { id: member.id, role: member.role, public_role: member.publicRole, display_name: member.displayName, colour: member.colour },
      ledger: ledgerInfo,
      ledgers: spaces.map((s) => ({ id: s.id, name: s.name, role: s.role, mode: s.mode })),
      spaces,
      active_space_id: ledgerId,
      pin: { enabled: pinEnabled, locked: pinLocked, timeout_minutes: Number(userRow.pin_timeout_minutes || 5) },
      org_pin: { required: !!orgPinRequired, unlocked: !orgPinRequired },
      server_time: nowIso(),
      today: todayFor(db, ledgerId, cfg.tz),
      app_version: cfg.appVersion,
      base_path: cfg.basePath,
      is_instance_admin: isInstanceAdmin(db, user.id),
    });
  });
}
