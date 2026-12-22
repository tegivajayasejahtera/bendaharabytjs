// @ts-check
// Bendahara v3 identity: session user → active space membership + role mapping.
import { ApiError } from "./http/errors.js";
import { listMemberships, ensurePersonalSpace, publicRole, orgUnlocked } from "./v3/spaces.js";

/**
 * @param {{db: import("node:sqlite").DatabaseSync, cfg: import("./config.js").Config}} app
 */
export function createIdentity(app) {
  const { db } = app;

  /**
   * Resolve the active space for an authenticated session. Throws 403 not_member for a foreign header.
   * @param {any} session
   * @param {any} userRow
   * @param {string | null} ledgerHeader
   */
  function resolve(session, userRow, ledgerHeader) {
    let rows = listMemberships(db, userRow.id);
    if (!rows.length) {
      ensurePersonalSpace(db, userRow.id);
      rows = listMemberships(db, userRow.id);
    }
    let row = null;
    if (ledgerHeader) {
      row = rows.find((r) => r.id === ledgerHeader) || null;
      if (!row) throw new ApiError(403, "not_member", "Akun ini tidak memiliki akses ke ruang tersebut.");
    } else {
      row = rows.find((r) => r.mode === "single") || rows[0];
    }
    const ts = Date.now();
    try { db.prepare("UPDATE users SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)").run(new Date(ts).toISOString(), userRow.id, new Date(ts - 60000).toISOString()); } catch { /* ignore */ }
    const ledger = row;
    const required = ledger.mode === "organisation" && !!ledger.org_pin_hash && !orgUnlocked(db, session.id, ledger, ts);
    return {
      sessionId: session.id,
      user: { id: userRow.id, username: userRow.email || userRow.username, email: userRow.email || userRow.username, displayName: userRow.display_name },
      member: { id: row.member_id, role: row.member_role, publicRole: publicRole(row.mode, row.member_role), displayName: row.member_name, colour: row.member_colour },
      ledgerId: row.id,
      ledger,
      orgPinRequired: required,
    };
  }

  return { resolve };
}
