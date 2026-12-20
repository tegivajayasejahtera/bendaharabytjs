// @ts-check
// Bendahara v3 spaces: personal / couple / business ledgers, memberships, seeding, role mapping.
import { withTx } from "../db/db.js";
import { insertRow, logChange, nowIso } from "../db/store.js";
import { DEFAULT_CATEGORIES } from "../domain/seed-categories.js";
import { uuidv7 } from "../domain/uuid.js";
import { todayIn } from "../domain/date.js";

export const PUBLIC_MODES = ["personal", "couple", "business"];
export const INTERNAL_MODES = ["single", "household", "organisation"];
export const modeToInternal = (/** @type {string} */ m) => (m === "personal" ? "single" : m === "couple" ? "household" : m === "business" ? "organisation" : m);
export const modeToPublic = (/** @type {string} */ m) => (m === "single" ? "personal" : m === "household" ? "couple" : m === "organisation" ? "business" : m);

/** Map internal v2 role to the public role name for a space mode. */
export function publicRole(/** @type {string} */ ledgerMode, /** @type {string} */ internalRole) {
  if (ledgerMode === "organisation") {
    if (internalRole === "admin") return "manager";
    if (internalRole === "member") return "admin";
  }
  return internalRole;
}

/** Map a requested public role to the internal member role stored in the DB. */
export function roleToInternal(/** @type {string} */ ledgerMode, /** @type {string} */ requested) {
  if (ledgerMode === "organisation") {
    if (requested === "owner") return "owner";
    if (requested === "manager") return "admin";
    if (requested === "admin") return "member";
    if (requested === "viewer") return "viewer";
    return null;
  }
  if (requested === "owner") return "owner";
  if (requested === "member") return "member";
  return null;
}

export function memberColourForIndex(/** @type {number} */ i) {
  const palette = ["cat-3", "cat-8", "cat-5", "cat-9", "cat-2", "cat-10", "cat-1"];
  return palette[i % palette.length];
}

/**
 * Get a user's membership and ledger, or null.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {string} userId
 */
export function accessOf(db, ledgerId, userId) {
  const m = /** @type {any} */ (db.prepare("SELECT * FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(ledgerId, userId));
  if (!m) return null;
  const l = /** @type {any} */ (db.prepare("SELECT * FROM ledgers WHERE id = ? AND deleted_at IS NULL").get(ledgerId));
  if (!l) return null;
  return { member: m, ledger: l };
}

/**
 * All live memberships for a user with their ledgers, personal first.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 */
export function listMemberships(db, userId) {
  return /** @type {any[]} */ (db.prepare(
    "SELECT l.*, m.id AS member_id, m.role AS member_role, m.display_name AS member_name, m.colour AS member_colour, m.sort AS member_sort, m.created_at AS member_created_at " +
    "FROM members m JOIN ledgers l ON l.id = m.ledger_id " +
    "WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL " +
    "ORDER BY CASE l.mode WHEN 'single' THEN 0 WHEN 'household' THEN 1 ELSE 2 END, l.created_at, l.id"
  ).all(userId));
}

/** Public space summary from a membership+ledger row (listMemberships shape or accessOf pair). */
export function spaceSummary(db, membership, ledger, userId) {
  const count = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM members WHERE ledger_id = ? AND deleted_at IS NULL").get(ledger.id)).n;
  return {
    id: ledger.id,
    name: ledger.name,
    mode: modeToPublic(ledger.mode),
    role: publicRole(ledger.mode, membership.role ?? membership.member_role),
    base_currency: ledger.base_currency,
    logo: ledger.logo || "",
    setup_completed_at: ledger.setup_completed_at || null,
    owner_user_id: ledger.owner_user_id || null,
    is_owner: ledger.owner_user_id === userId || (membership.role ?? membership.member_role) === "owner",
    member_count: Number(count),
    org_pin_enabled: !!ledger.org_pin_hash,
    review_threshold: Number(ledger.review_threshold || 0),
    approval_required: !!ledger.approval_required,
    approval_threshold: Number(ledger.approval_threshold || 0),
    profile: parseProfile(ledger.profile),
  };
}

export function parseProfile(/** @type {unknown} */ raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string" && raw) { try { return JSON.parse(raw); } catch { return {}; } }
  return {};
}

export function listSpaces(db, userId) {
  return listMemberships(db, userId).map((r) => spaceSummary(db, r, r, userId));
}

/** Public ledger fields for /api/me. */
export function ledgerPublic(ledger) {
  return {
    id: ledger.id,
    name: ledger.name,
    mode: modeToPublic(ledger.mode),
    base_currency: ledger.base_currency,
    setup_completed_at: ledger.setup_completed_at || null,
    version: ledger.version,
    owner_user_id: ledger.owner_user_id || null,
    logo: ledger.logo || "",
    profile: parseProfile(ledger.profile),
    approval_required: !!ledger.approval_required,
    approval_threshold: Number(ledger.approval_threshold || 0),
    review_threshold: Number(ledger.review_threshold || 0),
    prive_account_id: ledger.prive_account_id || null,
    org_pin_enabled: !!ledger.org_pin_hash,
    created_at: ledger.created_at,
    updated_at: ledger.updated_at,
    created_by: ledger.created_by,
    updated_by: ledger.updated_by,
    deleted_at: ledger.deleted_at,
  };
}

/**
 * Seed categories, default settings and a default cash account for a new space.
 * Must run inside the caller's transaction.
 */
export function seedSpace(db, { ledgerId, mode, actorMemberId, now, tz = "Asia/Makassar" }) {
  let sort = 0;
  for (const c of DEFAULT_CATEGORIES) {
    const pid = uuidv7();
    insertRow(db, "categories", ledgerId, pid, {
      parent_id: null, kind: c.kind, name: c.name, icon: c.icon, colour: c.colour,
      system_key: c.system_key ?? null, budget_group: c.budget_group ?? null, sort: sort++, archived: 0,
    }, actorMemberId, now);
    let csort = 0;
    for (const child of c.children) {
      insertRow(db, "categories", ledgerId, uuidv7(), {
        parent_id: pid, kind: c.kind, name: child, icon: c.icon, colour: c.colour,
        system_key: null, budget_group: c.budget_group ?? null, sort: csort++, archived: 0,
      }, actorMemberId, now);
    }
  }
  if (mode === "organisation") {
    insertRow(db, "categories", ledgerId, uuidv7(), {
      parent_id: null, kind: "income", name: "Modal Owner", icon: "briefcase", colour: "cat-2", system_key: "owner_capital", budget_group: null, sort: sort++, archived: 0,
    }, actorMemberId, now);
    insertRow(db, "categories", ledgerId, uuidv7(), {
      parent_id: null, kind: "expense", name: "Prive Owner", icon: "user", colour: "cat-8", system_key: "owner_draw", budget_group: "want", sort: sort++, archived: 0,
    }, actorMemberId, now);
  }
  const settings = {
    base_currency: "IDR", timezone: tz, week_start: 1, budget_alert_pct: 80, currencies: ["IDR"], last_budget_celebrated: null,
    cycle_start_day: 1, budget_method: "custom", budget_groups_enabled: true, emergency_months: 3,
    show_remaining: false, warn_before_over: true, language: "id",
  };
  for (const [key, value] of Object.entries(settings)) {
    insertRow(db, "settings", ledgerId, "L:" + key, { member_id: null, key, value }, actorMemberId, now);
  }
  const today = todayIn(tz);
  const acctName = mode === "single" ? "Tunai" : mode === "household" ? "Kas Bersama" : "Kas Usaha";
  insertRow(db, "accounts", ledgerId, uuidv7(), {
    name: acctName, kind: "cash", currency: "IDR", opening_balance: 0, opening_date: today,
    owner_member_id: null, icon: "wallet", colour: "cat-3", include_in_total: 1, note: "", sort: 0, archived: 0,
  }, actorMemberId, now);
}

/**
 * Add the owner capital/draw system categories to a personal ledger (when Prive is connected).
 * @param {any} db
 */
export function ensurePriveCategories(db, ledgerId, actorMemberId, now) {
  const has = (/** @type {string} */ key) => /** @type {any} */ (db.prepare("SELECT 1 AS x FROM categories WHERE ledger_id = ? AND system_key = ? AND deleted_at IS NULL").get(ledgerId, key));
  const sort = /** @type {any} */ (db.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM categories WHERE ledger_id = ?").get(ledgerId)).n;
  if (!has("owner_capital")) insertRow(db, "categories", ledgerId, uuidv7(), { parent_id: null, kind: "income", name: "Modal Owner", icon: "briefcase", colour: "cat-2", system_key: "owner_capital", budget_group: null, sort, archived: 0 }, actorMemberId, now);
  if (!has("owner_draw")) insertRow(db, "categories", ledgerId, uuidv7(), { parent_id: null, kind: "expense", name: "Prive Owner", icon: "user", colour: "cat-8", system_key: "owner_draw", budget_group: "want", sort: sort + 1, archived: 0 }, actorMemberId, now);
}

/**
 * Create a space and its owner membership. Returns {space, ledgerId, memberId}.
 * @param {any} db
 * @param {{userId: string, memberName: string, mode: "personal"|"couple"|"business", name: string, tz?: string, now?: string}} input
 */
export function createSpace(db, { userId, memberName, mode, name, tz = "Asia/Makassar", now = nowIso() }) {
  const internal = modeToInternal(mode);
  if (!INTERNAL_MODES.includes(internal)) throw new Error("invalid mode");
  const cleanName = String(name || "").trim().slice(0, 60) || (mode === "personal" ? "Pribadi" : mode === "couple" ? "Ruang Bersama" : "Usaha");
  return withTx(db, () => {
    const ledgerId = uuidv7();
    insertRow(db, "ledgers", ledgerId, ledgerId, {
      name: cleanName, setup_completed_at: now, logo: "", profile: {}, approval_required: 0, approval_threshold: 0, review_threshold: 0,
    }, null, now, { mode: internal, base_currency: "IDR", owner_user_id: userId });
    const memberId = uuidv7();
    insertRow(db, "members", ledgerId, memberId, { display_name: String(memberName || "Anggota").slice(0, 60), colour: memberColourForIndex(0), sort: 0 }, memberId, now, { user_id: userId, role: "owner" });
    seedSpace(db, { ledgerId, mode: internal, actorMemberId: memberId, now, tz });
    const ledger = /** @type {any} */ (db.prepare("SELECT * FROM ledgers WHERE id = ?").get(ledgerId));
    const member = /** @type {any} */ (db.prepare("SELECT * FROM members WHERE id = ?").get(memberId));
    return { space: spaceSummary(db, member, ledger, userId), ledgerId, memberId };
  });
}

/** Ensure a user has a personal space; returns its ledger row. */
export function ensurePersonalSpace(db, userId) {
  const existing = listMemberships(db, userId).find((r) => r.mode === "single");
  if (existing) return existing;
  const u = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE id = ?").get(userId));
  const name = u?.display_name || "Pribadi";
  createSpace(db, { userId, memberName: name, mode: "personal", name: "Pribadi" });
  return listMemberships(db, userId).find((r) => r.mode === "single");
}

/** The first registered account acts as the self-host instance admin (backup, global rate provider). */
export function isInstanceAdmin(db, userId) {
  const r = /** @type {any} */ (db.prepare("SELECT id FROM users ORDER BY created_at, id LIMIT 1").get());
  return !!r && r.id === userId;
}

/** Record a user's activity for today (streak source). */
export function markActivityDay(db, userId, tz = "Asia/Makassar") {
  try {
    const date = todayIn(tz);
    db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, ?)").run(userId, date);
  } catch { /* ignore */ }
}

/**
 * Update allowed ledger fields with a change_log entry so clients pull the new row.
 * @param {any} db
 * @param {string} ledgerId
 * @param {Record<string, unknown>} fields
 * @param {string} actorMemberId
 * @param {string} now
 */
export function updateLedger(db, ledgerId, fields, actorMemberId, now) {
  const allowed = ["name", "logo", "profile", "approval_required", "approval_threshold", "review_threshold", "org_pin_hash", "org_pin_timeout_minutes", "prive_account_id", "setup_completed_at"];
  const cols = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    if (!allowed.includes(k)) continue;
    cols.push(k + " = ?");
    vals.push(k === "profile" ? JSON.stringify(v ?? {}) : k === "approval_required" ? (v ? 1 : 0) : v);
  }
  if (!cols.length) return;
  const version = logChange(db, ledgerId, "ledgers", ledgerId, "upsert", actorMemberId, now);
  db.prepare("UPDATE ledgers SET " + cols.join(", ") + ", version = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(...vals, version, now, actorMemberId, ledgerId);
}

/** Check and consume an org unlock window for a session. */
export function orgUnlocked(db, sessionId, ledger, nowMs = Date.now()) {
  if (!ledger.org_pin_hash) return true;
  const row = /** @type {any} */ (db.prepare("SELECT unlocked_at FROM space_unlocks WHERE session_id = ? AND ledger_id = ?").get(sessionId, ledger.id));
  if (!row) return false;
  const mins = Number(ledger.org_pin_timeout_minutes || 5);
  return nowMs - Date.parse(row.unlocked_at) <= mins * 60000;
}

/** Ledger-scoped tables purged (hard-deleted) together with a ledger row. */
const LEDGER_SCOPED_TABLES = [
  "transactions", "receipts", "accounts", "categories", "budgets", "tags", "goals", "loans",
  "recurring", "card_statements", "activities", "change_log", "applied_ops", "settings",
  "currency_rates", "schedule_events", "journal_entries", "info_items", "simulations",
  "assets", "investments", "investment_trades", "dca_plans", "invites", "space_unlocks",
  "push_subscriptions", "push_deliveries",
];

/**
 * Hard-delete one ledger and every row scoped to it (all dependent tables, members, ledger).
 * Runs synchronously; callers that combine it with other writes wrap it in a transaction.
 * Receipt files live outside SQLite and must be removed by the caller.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {string} [now]
 */
export function purgeLedger(db, ledgerId, now = nowIso()) {
  // Other ledgers may point their Prive wallet at an account in this ledger; clear + sync that change.
  const referencing = /** @type {{id: string}[]} */ (db.prepare("SELECT id FROM ledgers WHERE prive_account_id IN (SELECT id FROM accounts WHERE ledger_id = ?)").all(ledgerId));
  for (const l of referencing) {
    const version = logChange(db, l.id, "ledgers", l.id, "upsert", null, now);
    db.prepare("UPDATE ledgers SET prive_account_id = NULL, version = ?, updated_at = ? WHERE id = ?").run(version, now, l.id);
  }
  for (const table of LEDGER_SCOPED_TABLES) db.prepare("DELETE FROM " + table + " WHERE ledger_id = ?").run(ledgerId);
  db.prepare("DELETE FROM members WHERE ledger_id = ?").run(ledgerId);
  db.prepare("DELETE FROM ledgers WHERE id = ?").run(ledgerId);
}

/**
 * Soft-delete + detach a member row from its user while preserving display_name for history.
 * @param {any} db
 * @param {any} member
 * @param {string} now
 */
function detachMember(db, member, now) {
  const version = logChange(db, member.ledger_id, "members", member.id, "delete", member.id, now);
  db.prepare("UPDATE members SET user_id = NULL, deleted_at = COALESCE(deleted_at, ?), version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?")
    .run(now, version, now, member.id, member.id, member.ledger_id);
}

/**
 * Earliest remaining live member of a ledger (excluding one user) whose account still exists.
 * @param {any} db
 * @param {string} ledgerId
 * @param {string} excludeUserId
 * @returns {any}
 */
function earliestRemainingMember(db, ledgerId, excludeUserId) {
  return db.prepare(
    "SELECT m.* FROM members m JOIN users u ON u.id = m.user_id " +
    "WHERE m.ledger_id = ? AND m.deleted_at IS NULL AND m.user_id IS NOT NULL AND m.user_id <> ? " +
    "ORDER BY m.sort, m.created_at, m.id LIMIT 1"
  ).get(ledgerId, excludeUserId);
}

/**
 * Promote a member to space owner (members.role + ledgers.owner_user_id), with change_log entries.
 * @param {any} db
 * @param {string} ledgerId
 * @param {any} heir
 * @param {string} now
 */
function promoteOwner(db, ledgerId, heir, now) {
  const memberVersion = logChange(db, ledgerId, "members", heir.id, "upsert", heir.id, now);
  db.prepare("UPDATE members SET role = 'owner', version = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ledger_id = ?")
    .run(memberVersion, now, heir.id, heir.id, ledgerId);
  const ledgerVersion = logChange(db, ledgerId, "ledgers", ledgerId, "upsert", heir.id, now);
  db.prepare("UPDATE ledgers SET owner_user_id = ?, version = ?, updated_at = ?, updated_by = ? WHERE id = ?")
    .run(heir.user_id, ledgerVersion, now, heir.id, ledgerId);
}

/**
 * Delete a user account and apply the space data rules in one transaction:
 * - sessions, org unlock windows, activity days, badges and the user row are deleted;
 * - personal (mode single) spaces owned by the user are purged with all their data;
 * - shared spaces owned by the user are transferred to the earliest remaining member, or purged
 *   when no other member remains;
 * - shared spaces where the user is a non-owner keep the space; the member row is detached
 *   (user_id NULL, soft-deleted, display_name preserved) so history keeps the display name.
 * Receipt files are not touched here; the returned deletedLedgers ids let the caller remove them.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 * @returns {{deletedLedgers: string[], transferred: {ledger_id: string, new_owner_user_id: string, new_owner_member_id: string}[], detached: string[]}}
 */
export function deleteAccountData(db, userId) {
  return withTx(db, () => {
    const now = nowIso();
    const user = /** @type {any} */ (db.prepare("SELECT id FROM users WHERE id = ?").get(userId));
    if (!user) throw new Error("user not found");
    // Push subscriptions belong to the deleted account even in spaces that survive (detach/purge).
    db.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM push_deliveries WHERE user_id = ?").run(userId);
    const memberships = /** @type {any[]} */ (db.prepare(
      "SELECT m.*, l.mode AS ledger_mode, l.owner_user_id AS ledger_owner_user_id, l.deleted_at AS ledger_deleted_at " +
      "FROM members m JOIN ledgers l ON l.id = m.ledger_id WHERE m.user_id = ? AND m.deleted_at IS NULL"
    ).all(userId));
    /** @type {string[]} */
    const deletedLedgers = [];
    /** @type {{ledger_id: string, new_owner_user_id: string, new_owner_member_id: string}[]} */
    const transferred = [];
    /** @type {string[]} */
    const detached = [];
    const seen = new Set();
    for (const m of memberships) {
      if (seen.has(m.ledger_id)) continue;
      seen.add(m.ledger_id);
      const ledgerId = m.ledger_id;
      if (m.ledger_deleted_at) { detachMember(db, m, now); detached.push(ledgerId); continue; }
      const isOwner = m.ledger_owner_user_id ? m.ledger_owner_user_id === userId : m.role === "owner";
      if (m.ledger_mode === "single" && isOwner) {
        purgeLedger(db, ledgerId, now);
        deletedLedgers.push(ledgerId);
        continue;
      }
      if (isOwner) {
        const heir = earliestRemainingMember(db, ledgerId, userId);
        if (!heir) {
          purgeLedger(db, ledgerId, now);
          deletedLedgers.push(ledgerId);
          continue;
        }
        promoteOwner(db, ledgerId, heir, now);
        detachMember(db, m, now);
        transferred.push({ ledger_id: ledgerId, new_owner_user_id: heir.user_id, new_owner_member_id: heir.id });
        continue;
      }
      detachMember(db, m, now);
      detached.push(ledgerId);
    }
    // Safety net: a ledger may still point at this user as owner without a live member row.
    const stray = /** @type {any[]} */ (db.prepare("SELECT * FROM ledgers WHERE owner_user_id = ?").all(userId));
    for (const ledger of stray) {
      if (ledger.deleted_at) {
        db.prepare("UPDATE ledgers SET owner_user_id = NULL WHERE id = ?").run(ledger.id);
        continue;
      }
      if (ledger.mode === "single") {
        purgeLedger(db, ledger.id, now);
        deletedLedgers.push(ledger.id);
        continue;
      }
      const heir = earliestRemainingMember(db, ledger.id, userId);
      if (!heir) {
        purgeLedger(db, ledger.id, now);
        deletedLedgers.push(ledger.id);
        continue;
      }
      promoteOwner(db, ledger.id, heir, now);
      transferred.push({ ledger_id: ledger.id, new_owner_user_id: heir.user_id, new_owner_member_id: heir.id });
    }
    // Detach any remaining member rows (old tombstones, soft-deleted ledgers) still naming this user.
    db.prepare("UPDATE members SET user_id = NULL WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM space_unlocks WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ?)").run(userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM activity_days WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM badges WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    return { deletedLedgers, transferred, detached };
  });
}
