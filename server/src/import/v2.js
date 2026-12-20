// @ts-check
// Bendahara v2 -> v3 database importer ("semua data").
// Always creates a NEW v3 space; each run adds a fresh space (re-running duplicates intentionally).
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openDb, withTx } from "../db/db.js";
import { insertRow, nowIso } from "../db/store.js";
import { uuidv7 } from "../domain/uuid.js";
import { modeToInternal } from "../v3/spaces.js";

export class ImportError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "ImportError";
    this.code = code;
  }
}

const MODES = ["couple", "personal", "business"];
const ACCOUNT_KINDS = new Set(["cash", "bank", "ewallet", "credit_card", "loan_payable", "loan_receivable"]);
const CATEGORY_KINDS = new Set(["expense", "income"]);
const SYSTEM_KEYS = new Set(["fee", "other_expense", "other_income", "owner_capital", "owner_draw"]);
const RECURRING_KINDS = new Set(["expense", "income", "transfer"]);
const ROLES = new Set(["owner", "admin", "member", "viewer"]);
const RATE_SOURCES = new Set(["auto", "manual"]);

/** Secret/unsafe setting keys that must never be carried over from v2. */
export function isUnsafeSettingKey(/** @type {unknown} */ key) {
  const k = String(key || "").toLowerCase();
  if (k.endsWith("_hash")) return true;
  for (const bad of ["secret", "pin", "token", "password"]) if (k.includes(bad)) return true;
  return false;
}

/** @param {unknown} v @param {any} fallback */
const or = (v, fallback) => (v === undefined || v === null ? fallback : v);
/** @param {unknown} v @param {number} def */
function num(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? n : def; }
/** @param {unknown} v @param {any} fallback */
function json(v, fallback) { try { return JSON.parse(String(v)); } catch { return fallback; } }

/** @param {DatabaseSync} src @param {string} table */
function tableExists(src, table) {
  return !!src.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
}
/** @param {DatabaseSync} src @param {string} table @returns {string[]} */
function tableColumns(src, table) {
  return /** @type {any[]} */ (src.prepare('PRAGMA table_info("' + table.replace(/"/g, '""') + '")').all()).map((r) => String(r.name));
}
/** @param {DatabaseSync} src @param {string} table */
function countRows(src, table) {
  try {
    if (!tableExists(src, table)) return 0;
    const r = /** @type {any} */ (src.prepare('SELECT COUNT(*) AS n FROM "' + table.replace(/"/g, '""') + '"').get());
    return Number(r ? r.n : 0);
  } catch { return 0; }
}
/**
 * Read explicit existing columns only (older v2 DBs may lack newer columns).
 * @param {DatabaseSync} src @param {string} table @param {string[]} wanted @param {string} [where] @param {any[]} [params]
 * @returns {any[]}
 */
function readTable(src, table, wanted, where, params = []) {
  if (!tableExists(src, table)) return [];
  const have = new Set(tableColumns(src, table));
  const picked = wanted.filter((c) => have.has(c));
  if (!picked.length) return [];
  const sql = "SELECT " + picked.map((c) => '"' + c + '"').join(", ") + ' FROM "' + table + '"' + (where ? " WHERE " + where : "");
  return /** @type {any[]} */ (src.prepare(sql).all(...params));
}
/** @param {DatabaseSync} src @param {string} table @param {string} ledgerId */
function countDeleted(src, table, ledgerId) {
  if (!tableExists(src, table)) return 0;
  const have = new Set(tableColumns(src, table));
  if (!have.has("deleted_at")) return 0;
  try {
    if (have.has("ledger_id")) {
      const r = /** @type {any} */ (src.prepare('SELECT COUNT(*) AS n FROM "' + table + '" WHERE deleted_at IS NOT NULL AND ledger_id = ?').get(ledgerId));
      return Number(r ? r.n : 0);
    }
    if (table === "ledgers") {
      const r = /** @type {any} */ (src.prepare("SELECT COUNT(*) AS n FROM ledgers WHERE deleted_at IS NOT NULL").get());
      return Number(r ? r.n : 0);
    }
  } catch { /* ignore */ }
  return 0;
}

const TABLES = {
  users: ["id", "username", "display_name", "email", "created_at", "last_seen_at"],
  ledgers: ["id", "name", "mode", "base_currency", "setup_completed_at", "created_at", "deleted_at"],
  members: ["id", "ledger_id", "user_id", "display_name", "colour", "role", "sort", "created_at", "deleted_at"],
  accounts: ["id", "ledger_id", "name", "kind", "currency", "opening_balance", "opening_date", "owner_member_id", "icon", "colour", "include_in_total", "credit_limit", "limit_group", "statement_day", "due_day", "min_payment_pct", "min_payment_floor", "note", "sort", "archived", "created_at", "deleted_at"],
  categories: ["id", "ledger_id", "parent_id", "kind", "name", "icon", "colour", "system_key", "sort", "archived", "created_at", "deleted_at"],
  tags: ["id", "ledger_id", "name", "colour", "created_at", "deleted_at"],
  budgets: ["id", "ledger_id", "category_id", "month", "amount", "carry_over", "start_month", "created_at", "deleted_at"],
  transactions: ["id", "ledger_id", "kind", "date", "account_id", "to_account_id", "category_id", "amount", "currency", "rate_to_base", "base_amount", "to_amount", "orig_amount", "orig_currency", "member_id", "note", "tag_ids", "parent_id", "recurring_id", "occurrence_date", "loan_id", "instalment_no", "goal_id", "created_at", "deleted_at"],
  receipts: ["id", "ledger_id", "tx_id", "mime", "bytes", "width", "height", "sha256", "created_at", "deleted_at"],
  goals: ["id", "ledger_id", "name", "target_amount", "target_date", "account_id", "initial_amount", "icon", "colour", "achieved_at", "sort", "archived", "created_at", "deleted_at"],
  loans: ["id", "ledger_id", "account_id", "direction", "counterparty", "principal", "annual_rate", "method", "term_months", "instalment", "due_day", "start_date", "first_instalment_no", "pay_account_id", "note", "closed_at", "created_at", "deleted_at"],
  recurring: ["id", "ledger_id", "name", "kind", "amount", "account_id", "to_account_id", "category_id", "member_id", "note", "freq", "interval", "day_of_month", "weekday", "month_of_year", "start_date", "end_date", "remind_days", "skipped_dates", "active", "created_at", "deleted_at"],
  card_statements: ["id", "ledger_id", "account_id", "period_end", "amount", "min_payment", "due_date", "created_at", "deleted_at"],
  settings: ["id", "ledger_id", "member_id", "key", "value", "created_at", "deleted_at"],
  currency_rates: ["ledger_id", "date", "code", "rate", "source", "fetched_at", "updated_by"],
};

/**
 * Import all live Bendahara v2 data from a v2 SQLite database into a NEW space of a v3 database.
 *
 * @param {{
 *   sourcePath?: string,
 *   targetDbPath?: string,
 *   db?: DatabaseSync,
 *   ownerEmail?: string,
 *   owner?: string,
 *   mode?: "couple"|"personal"|"business",
 *   name?: string,
 *   dryRun?: boolean,
 *   log?: { info?: Function, warn?: Function },
 * }} options
 */
export async function importV2Database(options) {
  const opts = options || {};
  const { sourcePath, targetDbPath, db: providedDb, dryRun = false } = opts;
  const ownerRef = String(opts.ownerEmail ?? opts.owner ?? "").trim();
  const mode = String(opts.mode || "couple");
  const log = opts.log || {};
  if (!sourcePath || typeof sourcePath !== "string") throw new ImportError("source_required", "Path basis data v2 wajib diisi.");
  if (!MODES.includes(mode)) throw new ImportError("invalid_mode", "Mode ruang tidak dikenal: " + mode + ". Pilih couple, personal, atau business.");
  if (!ownerRef) throw new ImportError("owner_required", "Email atau username pemilik tujuan wajib diisi.");
  if (!providedDb && !targetDbPath) throw new ImportError("target_required", "Path basis data v3 tujuan wajib diisi.");

  const srcFile = path.resolve(sourcePath);
  if (!fs.existsSync(srcFile)) throw new ImportError("source_not_found", "Basis data v2 tidak ditemukan: " + srcFile);

  /** @type {DatabaseSync} */
  let src;
  try {
    src = new DatabaseSync(srcFile, { readOnly: true });
  } catch (e) {
    throw new ImportError("source_unreadable", "Basis data v2 tidak bisa dibuka: " + (e instanceof Error ? e.message : String(e)));
  }

  let targetOwned = false;
  /** @type {DatabaseSync} */
  let db;
  try {
    if (providedDb) db = providedDb;
    else {
      const targetFile = path.resolve(/** @type {string} */ (targetDbPath));
      if (dryRun) {
        if (!fs.existsSync(targetFile)) throw new ImportError("target_not_found", "Basis data v3 tujuan tidak ditemukan: " + targetFile);
        try {
          db = new DatabaseSync(targetFile, { readOnly: true });
        } catch (e) {
          throw new ImportError("target_unreadable", "Basis data v3 tujuan tidak bisa dibuka: " + (e instanceof Error ? e.message : String(e)));
        }
      } else {
        db = openDb(targetFile, { backupDir: path.join(path.dirname(targetFile), "backups"), log: log.info ? log : undefined });
        targetOwned = true;
      }
    }

    const plan = buildPlan(src, db, { ownerRef, mode, name: opts.name, dryRun });
    const now = nowIso();
    const newLedgerId = plan.ledgerId;

    if (!dryRun) {
      withTx(db, () => applyPlan(db, plan, newLedgerId, now));
      log.info?.("v2_import_done", { ledgerId: newLedgerId, mode, dryRun: false });
    } else {
      log.info?.("v2_import_dry_run", { mode, dryRun: true });
    }

    const summary = {
      dryRun,
      mode,
      spaceId: dryRun ? null : newLedgerId,
      spaceName: plan.name,
      owner: { userId: plan.ownerUserId, email: plan.ownerEmail, memberId: plan.ownerMemberId },
      source: { path: sourcePath, ledgerId: plan.sourceLedgerId, name: plan.sourceLedgerName, mode: plan.sourceLedgerMode },
      imported: {
        ledgers: 1,
        members: plan.members.length,
        accounts: plan.accounts.length,
        categories: plan.categories.length,
        tags: plan.tags.length,
        budgets: plan.budgets.length,
        transactions: plan.transactions.length,
        receipts: plan.receipts.length,
        goals: plan.goals.length,
        loans: plan.loans.length,
        recurring: plan.recurring.length,
        card_statements: plan.cardStatements.length,
        settings: plan.settings.length,
        currency_rates: plan.rates.length,
      },
      skipped: plan.skipped,
      warnings: plan.warnings,
    };
    return summary;
  } finally {
    try { src.close(); } catch { /* ignore */ }
    if (targetOwned) { try { db?.close(); } catch { /* ignore */ } }
  }
}

/**
 * Plan every mapping and row id in memory (no target writes). Throws ImportError on blocking problems.
 * @param {DatabaseSync} src
 * @param {DatabaseSync} db
 * @param {{ownerRef: string, mode: string, name?: string, dryRun: boolean}} o
 */
function buildPlan(src, db, o) {
  if (!tableExists(src, "ledgers")) throw new ImportError("not_v2", "Berkas bukan basis data Bendahara v2 (tabel ledgers tidak ditemukan).");
  if (!tableExists(db, "users") || !tableColumns(db, "users").includes("email")) {
    throw new ImportError("target_not_v3", "Basis data tujuan bukan basis data Bendahara v3 yang sudah dimigrasi.");
  }

  // ---- Resolve target owner ----
  const refLower = o.ownerRef.toLowerCase();
  let owner = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE lower(email) = ? OR lower(username) = ? ORDER BY created_at, id LIMIT 1").get(refLower, refLower));
  if (!owner) {
    // Accept a bare email local part (e.g. "alam" for alam@example.com) only when unambiguous.
    const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM users ORDER BY created_at, id").all()).filter((u) => {
      const email = String(u.email || "").toLowerCase();
      return email.includes("@") && email.split("@")[0] === refLower;
    });
    if (rows.length === 1) owner = rows[0];
  }
  if (!owner) throw new ImportError("owner_not_found", "Pengguna tujuan tidak ditemukan: " + o.ownerRef + ". Daftarkan dulu di Bendahara v3 atau periksa email/username.");
  const ownerUserId = String(owner.id);
  const ownerEmail = String(owner.email || owner.username || "");

  // ---- Source snapshot (live rows of the single live ledger) ----
  const liveLedgers = readTable(src, "ledgers", TABLES.ledgers, "deleted_at IS NULL", []);
  if (!liveLedgers.length) throw new ImportError("no_ledger", "Tidak ada ruang (ledger) aktif di basis data v2.");
  if (liveLedgers.length > 1) throw new ImportError("multiple_ledgers", "Basis data v2 berisi " + liveLedgers.length + " ruang aktif; impor ini hanya mendukung satu ruang.");
  const srcLedger = liveLedgers[0];
  const oldLedgerId = String(srcLedger.id);

  /** @param {string} table */
  const live = (table) => readTable(src, table, TABLES[table] || [], "ledger_id = ? AND deleted_at IS NULL", [oldLedgerId]);
  const srcUsers = readTable(src, "users", TABLES.users, "", []);
  const srcMembers = live("members");
  const srcAccounts = live("accounts");
  const srcCategories = live("categories");
  const srcTags = live("tags");
  const srcBudgets = live("budgets");
  const srcGoals = live("goals");
  const srcLoans = live("loans");
  const srcRecurring = live("recurring");
  const srcCardStatements = live("card_statements");
  const srcSettings = live("settings");
  const srcTransactions = live("transactions");
  const srcReceipts = live("receipts");
  const srcRates = tableExists(src, "currency_rates")
    ? readTable(src, "currency_rates", TABLES.currency_rates, "ledger_id = ? OR ledger_id = '*'", [oldLedgerId])
    : [];

  const skipped = [];
  const warnings = [];
  /** @param {string} table @param {number} count @param {string} reason */
  const addSkip = (table, count, reason) => { if (count > 0) skipped.push({ table, count, reason }); };

  // Deleted source tombstones are not re-created in v3; report them.
  for (const t of ["members", "accounts", "categories", "tags", "budgets", "goals", "loans", "recurring", "card_statements", "settings", "transactions", "receipts"]) {
    addSkip(t, countDeleted(src, t, oldLedgerId), "baris berstatus dihapus (deleted_at) dilewati");
  }

  // ---- Members ----
  const srcUserById = new Map(srcUsers.map((u) => [String(u.id), u]));
  const v3Users = /** @type {any[]} */ (db.prepare("SELECT id, email, username, display_name FROM users").all());
  const ownerEmailLower = String(owner.email || "").toLowerCase();
  const ownerUserLower = String(owner.username || "").toLowerCase();
  const ownerLocal = ownerEmailLower.includes("@") ? ownerEmailLower.split("@")[0] : "";
  const ownerDisplay = String(owner.display_name || "").trim().toLowerCase();
  const ownerKeys = new Set([ownerEmailLower, ownerUserLower, ownerLocal].filter(Boolean));
  const usedUserIds = new Set([ownerUserId]);
  const usedPlaceholder = new Set();
  const memberMap = new Map();
  /** @type {{newId: string, userId: string, displayName: string, colour: string, role: string, sort: number}[]} */
  const membersPlan = [];
  let ownerMemberId = "";
  let ownerMatchedV2 = false;
  let memberSort = 0;
  for (const m of srcMembers) {
    const u = srcUserById.get(String(m.user_id));
    const v2Username = String(u?.username || "").toLowerCase();
    const v2Email = String(u?.email || "").toLowerCase();
    const v2UserDisplay = String(u?.display_name || "").trim().toLowerCase();
    const memberDisplay = String(m.display_name || "").trim().toLowerCase();
    const matchesOwner = !ownerMatchedV2 && (
      (v2Username && (ownerKeys.has(v2Username) || (ownerDisplay && v2UserDisplay === ownerDisplay))) ||
      (v2Email && ownerKeys.has(v2Email)) ||
      (ownerDisplay && memberDisplay === ownerDisplay)
    );
    const base = {
      newId: uuidv7(),
      displayName: String(m.display_name || u?.display_name || "Anggota").slice(0, 60),
      colour: String(m.colour || "cat-3"),
      sort: Number.isInteger(Number(m.sort)) ? Number(m.sort) : memberSort,
    };
    memberSort++;
    if (matchesOwner) {
      ownerMatchedV2 = true;
      ownerMemberId = base.newId;
      membersPlan.push({ ...base, userId: ownerUserId, role: "owner" });
      memberMap.set(String(m.id), base.newId);
      continue;
    }
    let userId = "";
    const candidates = new Set([v2Username, v2Email].filter(Boolean));
    const match = v3Users.find((u3) => {
      const em = String(u3.email || "").toLowerCase();
      const un = String(u3.username || "").toLowerCase();
      const local = em.includes("@") ? em.split("@")[0] : "";
      return candidates.has(em) || candidates.has(un) || (candidates.has(local) && !usedUserIds.has(String(u3.id)));
    });
    if (match && !usedUserIds.has(String(match.id))) {
      userId = String(match.id);
    } else {
      let placeholder = "v2-import:" + String(m.user_id || ("member-" + m.id));
      let n = 1;
      while (usedUserIds.has(placeholder) || usedPlaceholder.has(placeholder)) placeholder = "v2-import:" + String(m.user_id || m.id) + ":" + n++;
      usedPlaceholder.add(placeholder);
      userId = placeholder;
      warnings.push("Anggota v2 \"" + base.displayName + "\" belum punya akun v3 yang cocok; disimpan sebagai anggota dengan user_id placeholder (" + userId + ").");
    }
    usedUserIds.add(userId);
    const role = ROLES.has(String(m.role)) ? String(m.role) : "member";
    membersPlan.push({ ...base, userId, role });
    memberMap.set(String(m.id), base.newId);
  }
  if (!ownerMatchedV2) {
    const synthetic = {
      newId: uuidv7(),
      userId: ownerUserId,
      displayName: String(owner.display_name || "Pemilik").slice(0, 60),
      colour: "cat-3",
      role: "owner",
      sort: -1,
    };
    membersPlan.unshift(synthetic);
    ownerMemberId = synthetic.newId;
    warnings.push("Pemilik tujuan tidak cocok dengan anggota v2 mana pun; anggota pemilik baru dibuat untuk akun ini.");
  }
  if (!membersPlan.some((m) => m.newId === ownerMemberId)) {
    // Defensive: owner id must always exist.
    const synthetic = { newId: uuidv7(), userId: ownerUserId, displayName: String(owner.display_name || "Pemilik").slice(0, 60), colour: "cat-3", role: "owner", sort: -1 };
    membersPlan.unshift(synthetic);
    ownerMemberId = synthetic.newId;
  }
  if (srcMembers.length > 2 && o.mode === "couple") {
    warnings.push("Ruang v2 berisi " + srcMembers.length + " anggota; semua diimpor ke ruang pasangan.");
  }

  // ---- Ledger / new space ----
  const ledgerId = uuidv7();
  const cleanName = String(o.name ?? srcLedger.name ?? "Impor Bendahara v2").trim().slice(0, 60) || "Impor Bendahara v2";
  const internalMode = modeToInternal(o.mode);
  const setupCompletedAt = String(srcLedger.setup_completed_at || nowIso());
  const baseCurrency = String(srcLedger.base_currency || "IDR").toUpperCase().slice(0, 3) || "IDR";

  // ---- Accounts ----
  const accountMap = new Map();
  const accountsPlan = [];
  for (const a of srcAccounts) {
    if (!ACCOUNT_KINDS.has(String(a.kind))) { addSkip("accounts", 1, "jenis akun tidak dikenal"); continue; }
    const newId = uuidv7();
    accountMap.set(String(a.id), newId);
    const owner = a.owner_member_id ? (memberMap.get(String(a.owner_member_id)) || null) : null;
    const kind = String(a.kind);
    const vals = {
      name: String(a.name || "Akun"), kind, currency: String(a.currency || "IDR"),
      opening_balance: Math.round(num(a.opening_balance, 0)), opening_date: String(a.opening_date || setupCompletedAt.slice(0, 10)),
      owner_member_id: owner, icon: String(a.icon || "wallet"), colour: String(a.colour || "cat-0"),
      include_in_total: num(a.include_in_total, 1) ? 1 : 0,
      credit_limit: a.credit_limit === null || a.credit_limit === undefined ? null : Math.round(num(a.credit_limit, 0)),
      limit_group: a.limit_group ?? null,
      statement_day: a.statement_day === null || a.statement_day === undefined ? null : Math.round(num(a.statement_day, 1)),
      due_day: a.due_day === null || a.due_day === undefined ? null : Math.round(num(a.due_day, 1)),
      min_payment_pct: num(a.min_payment_pct, 10), min_payment_floor: Math.round(num(a.min_payment_floor, 50000)),
      note: String(a.note || ""), sort: Math.round(num(a.sort, 0)), archived: num(a.archived, 0) ? 1 : 0,
    };
    if (kind === "credit_card" && !(vals.credit_limit > 0 && vals.statement_day !== null && vals.due_day !== null)) {
      addSkip("accounts", 1, "akun kartu kredit tidak memenuhi syarat v3 (limit/tanggal cetak/jatuh tempo)");
      accountMap.delete(String(a.id));
      continue;
    }
    accountsPlan.push({ newId, vals });
  }

  // ---- Categories ----
  const categoryMap = new Map();
  const categoriesPlan = [];
  for (const c of srcCategories) {
    const kind = String(c.kind);
    if (!CATEGORY_KINDS.has(kind)) { addSkip("categories", 1, "jenis kategori tidak dikenal"); continue; }
    const newId = uuidv7();
    categoryMap.set(String(c.id), newId);
    const rawKey = c.system_key ?? null;
    const systemKey = rawKey !== null && SYSTEM_KEYS.has(String(rawKey)) ? String(rawKey) : null;
    categoriesPlan.push({
      oldId: String(c.id), newId,
      vals: {
        parent_id: null, kind, name: String(c.name || "Kategori"), icon: String(c.icon || "circle-ellipsis"),
        colour: String(c.colour || "cat-0"), system_key: systemKey, budget_group: null,
        sort: Math.round(num(c.sort, 0)), archived: num(c.archived, 0) ? 1 : 0,
      },
    });
  }
  for (const c of categoriesPlan) {
    const src = srcCategories.find((r) => String(r.id) === c.oldId);
    const pid = src && src.parent_id ? categoryMap.get(String(src.parent_id)) : null;
    c.vals.parent_id = pid || null;
  }
  const categoriesBySystem = new Map();
  const firstCategoryByKind = new Map();
  for (const c of categoriesPlan) {
    const k = c.vals.system_key;
    if (k && !categoriesBySystem.has(k)) categoriesBySystem.set(k, c.newId);
    if (!firstCategoryByKind.has(c.vals.kind)) firstCategoryByKind.set(c.vals.kind, c.newId);
  }
  /** @param {string} kind */
  const fallbackCategory = (kind) => (kind === "expense"
    ? (categoriesBySystem.get("other_expense") || firstCategoryByKind.get("expense") || null)
    : (categoriesBySystem.get("other_income") || firstCategoryByKind.get("income") || null));

  // ---- Tags ----
  const tagMap = new Map();
  const tagsPlan = [];
  for (const t of srcTags) {
    const newId = uuidv7();
    tagMap.set(String(t.id), newId);
    tagsPlan.push({ newId, vals: { name: String(t.name || "Tag"), colour: String(t.colour || "cat-0") } });
  }

  // ---- Budgets ----
  const budgetsPlan = [];
  for (const b of srcBudgets) {
    const cat = categoryMap.get(String(b.category_id));
    if (!cat) { addSkip("budgets", 1, "kategori anggaran tidak ditemukan"); continue; }
    const month = String(b.month || "");
    if (!(month === "*" || /^\d{4}-\d{2}$/.test(month))) { addSkip("budgets", 1, "format bulan anggaran tidak valid"); continue; }
    budgetsPlan.push({
      newId: uuidv7(),
      vals: {
        category_id: cat, month, amount: Math.round(num(b.amount, 0)), carry_over: num(b.carry_over, 0) ? 1 : 0,
        start_month: month === "*" ? String(b.start_month || nowIso().slice(0, 7)) : null,
      },
    });
  }

  // ---- Goals ----
  const goalMap = new Map();
  const goalsPlan = [];
  for (const g of srcGoals) {
    const newId = uuidv7();
    goalMap.set(String(g.id), newId);
    goalsPlan.push({
      newId,
      vals: {
        name: String(g.name || "Tujuan"), target_amount: Math.round(num(g.target_amount, 0)),
        target_date: g.target_date ?? null, account_id: g.account_id ? (accountMap.get(String(g.account_id)) || null) : null,
        initial_amount: Math.round(num(g.initial_amount, 0)), icon: String(g.icon || "target"), colour: String(g.colour || "cat-2"),
        achieved_at: g.achieved_at ?? null, sort: Math.round(num(g.sort, 0)), archived: num(g.archived, 0) ? 1 : 0,
      },
    });
  }

  // ---- Loans ----
  const loanMap = new Map();
  const loansPlan = [];
  for (const l of srcLoans) {
    const acct = accountMap.get(String(l.account_id));
    if (!acct) { addSkip("loans", 1, "akun pinjaman tidak ditemukan"); continue; }
    const newId = uuidv7();
    loanMap.set(String(l.id), newId);
    const direction = l.direction === "receivable" ? "receivable" : "payable";
    const method = ["annuity", "flat", "none"].includes(String(l.method)) ? String(l.method) : "none";
    let term = l.term_months === null || l.term_months === undefined ? null : Math.round(num(l.term_months, 0));
    let instalment = l.instalment === null || l.instalment === undefined ? null : Math.round(num(l.instalment, 0));
    if (term === null && instalment === null) { addSkip("loans", 1, "pinjaman tanpa tenor/cicilan dilewati"); continue; }
    loansPlan.push({
      newId,
      vals: {
        account_id: acct, direction, counterparty: String(l.counterparty || "-"), principal: Math.round(num(l.principal, 1)),
        annual_rate: num(l.annual_rate, 0), method, term_months: term, instalment,
        due_day: Math.max(1, Math.min(31, Math.round(num(l.due_day, 1)))), start_date: String(l.start_date || setupCompletedAt.slice(0, 10)),
        first_instalment_no: Math.round(num(l.first_instalment_no, 1)),
        pay_account_id: l.pay_account_id ? (accountMap.get(String(l.pay_account_id)) || null) : null,
        note: String(l.note || ""), closed_at: l.closed_at ?? null,
      },
    });
  }

  // ---- Recurring ----
  const recurringMap = new Map();
  const recurringPlan = [];
  for (const r of srcRecurring) {
    const kind = String(r.kind);
    if (!RECURRING_KINDS.has(kind)) { addSkip("recurring", 1, "jenis transaksi berulang tidak dikenal"); continue; }
    const acct = accountMap.get(String(r.account_id));
    if (!acct) { addSkip("recurring", 1, "akun transaksi berulang tidak ditemukan"); continue; }
    let toAccount = null;
    let cat = null;
    if (kind === "transfer") {
      toAccount = accountMap.get(String(r.to_account_id));
      if (!toAccount || toAccount === acct) { addSkip("recurring", 1, "akun tujuan transfer berulang tidak valid"); continue; }
    } else {
      cat = categoryMap.get(String(r.category_id)) || fallbackCategory(kind);
      if (!cat) { addSkip("recurring", 1, "kategori transaksi berulang tidak ditemukan"); continue; }
    }
    const newId = uuidv7();
    recurringMap.set(String(r.id), newId);
    const skippedDates = json(or(r.skipped_dates, "[]"), []);
    recurringPlan.push({
      newId,
      vals: {
        name: String(r.name || "Berulang"), kind, amount: Math.round(num(r.amount, 1)), account_id: acct,
        to_account_id: toAccount, category_id: cat, member_id: r.member_id ? (memberMap.get(String(r.member_id)) || null) : null,
        note: String(r.note || ""), freq: ["daily", "weekly", "monthly", "yearly"].includes(String(r.freq)) ? String(r.freq) : "monthly",
        interval: Math.max(1, Math.min(24, Math.round(num(r.interval, 1)))),
        day_of_month: r.day_of_month === null || r.day_of_month === undefined ? null : Math.round(num(r.day_of_month, 1)),
        weekday: r.weekday === null || r.weekday === undefined ? null : Math.round(num(r.weekday, 1)),
        month_of_year: r.month_of_year === null || r.month_of_year === undefined ? null : Math.round(num(r.month_of_year, 1)),
        start_date: String(r.start_date || setupCompletedAt.slice(0, 10)), end_date: r.end_date ?? null,
        remind_days: Math.max(0, Math.min(30, Math.round(num(r.remind_days, 3)))),
        skipped_dates: Array.isArray(skippedDates) ? skippedDates : [], active: num(r.active, 1) ? 1 : 0,
      },
    });
  }

  // ---- Card statements ----
  const cardStatementsPlan = [];
  for (const s of srcCardStatements) {
    const acct = accountMap.get(String(s.account_id));
    if (!acct) { addSkip("card_statements", 1, "akun tagihan kartu tidak ditemukan"); continue; }
    cardStatementsPlan.push({
      newId: uuidv7(),
      vals: {
        account_id: acct, period_end: String(s.period_end || ""), amount: Math.round(num(s.amount, 0)),
        min_payment: s.min_payment === null || s.min_payment === undefined ? null : Math.round(num(s.min_payment, 0)),
        due_date: String(s.due_date || ""),
      },
    });
  }

  // ---- Settings (safe keys only) ----
  const settingsPlan = [];
  const seenSettingIds = new Set();
  let unsafeSettingCount = 0;
  let invalidSettingCount = 0;
  for (const s of srcSettings) {
    const key = String(s.key || "");
    if (!key || isUnsafeSettingKey(key)) { unsafeSettingCount++; continue; }
    let value;
    try { value = JSON.parse(String(s.value)); } catch { invalidSettingCount++; continue; }
    // Remap settings that point at old v2 row ids.
    if (key === "last_account_id") value = typeof value === "string" ? (accountMap.get(value) || null) : null;
    else if (key === "setup_by") value = typeof value === "string" ? (memberMap.get(value) || null) : null;
    const mappedMember = s.member_id ? (memberMap.get(String(s.member_id)) || null) : null;
    if (s.member_id && !mappedMember) { invalidSettingCount++; continue; }
    const id = mappedMember ? ("M:" + mappedMember + ":" + key) : ("L:" + key);
    if (seenSettingIds.has(id)) { invalidSettingCount++; continue; }
    seenSettingIds.add(id);
    settingsPlan.push({ id, vals: { member_id: mappedMember, key, value } });
  }
  addSkip("settings", unsafeSettingCount, "kunci pengaturan sensitif/tidak aman (hash/secret/pin/token/password) dilewati");
  addSkip("settings", invalidSettingCount, "baris pengaturan tidak valid atau duplikat dilewati");

  // ---- Currency rates ----
  const rateByKey = new Map();
  for (const r of srcRates) {
    const code = String(r.code || "").toUpperCase();
    const rate = Number(r.rate);
    const source = RATE_SOURCES.has(String(r.source)) ? String(r.source) : "auto";
    if (code.length !== 3 || !Number.isFinite(rate) || rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ""))) continue;
    const key = String(r.date) + "|" + code;
    const prev = rateByKey.get(key);
    if (!prev || (source === "manual" && prev.source !== "manual")) {
      rateByKey.set(key, { date: String(r.date), code, rate, source, fetched_at: String(r.fetched_at || nowIso()) });
    }
  }
  const ratesPlan = [...rateByKey.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

  // ---- Transactions ----
  const txPlan = [];
  const txIdMap = new Map();
  const srcAccountById = new Map(srcAccounts.map((a) => [String(a.id), a]));
  let txSkipped = 0;
  /** @type {{oldAccountId: string, newId: string, vals: any, oldParentId: string | null}[]} */
  const staged = [];
  for (const t of srcTransactions) {
    const kind = String(t.kind);
    if (!["expense", "income", "transfer", "adjustment"].includes(kind)) { txSkipped++; continue; }
    const accountId = accountMap.get(String(t.account_id));
    if (!accountId) { txSkipped++; continue; }
    const account = srcAccountById.get(String(t.account_id));
    const amount = Math.round(num(t.amount, 0));
    let toAccountId = null;
    let toAmount = null;
    let categoryId = null;
    if (kind === "transfer") {
      toAccountId = accountMap.get(String(t.to_account_id));
      if (!toAccountId || toAccountId === accountId || amount <= 0) { txSkipped++; continue; }
      const toAcc = srcAccountById.get(String(t.to_account_id));
      toAmount = t.to_amount === null || t.to_amount === undefined ? null : Math.round(num(t.to_amount, 0));
      if (toAmount === null || toAmount <= 0) {
        if (toAcc && String(toAcc.currency || "IDR") === String(account?.currency || "IDR")) toAmount = amount;
        else { txSkipped++; continue; }
      }
    } else if (kind === "expense" || kind === "income") {
      if (amount <= 0) { txSkipped++; continue; }
      categoryId = categoryMap.get(String(t.category_id)) || fallbackCategory(kind);
      if (!categoryId) { txSkipped++; continue; }
    } else if (kind === "adjustment") {
      if (amount === 0) { txSkipped++; continue; }
    }
    const currency = String(t.currency || account?.currency || "IDR");
    let rateToBase = num(t.rate_to_base, 1);
    if (!(rateToBase > 0)) rateToBase = currency === "IDR" ? 1 : 1;
    const baseAmount = Math.round(num(t.base_amount, amount));
    let origAmount = null;
    let origCurrency = null;
    if (t.orig_amount !== null && t.orig_amount !== undefined && t.orig_currency) {
      origAmount = Math.round(num(t.orig_amount, 0));
      origCurrency = String(t.orig_currency);
      if (!origCurrency) { origAmount = null; origCurrency = null; }
    }
    const memberId = memberMap.get(String(t.member_id)) || ownerMemberId;
    const parsedTags = json(or(t.tag_ids, "[]"), []);
    const tagIds = Array.isArray(parsedTags) ? parsedTags.map((id) => tagMap.get(String(id))).filter(Boolean) : [];
    let recurringId = null;
    let occurrenceDate = null;
    if (t.recurring_id && t.occurrence_date) {
      const rid = recurringMap.get(String(t.recurring_id));
      if (rid) { recurringId = rid; occurrenceDate = String(t.occurrence_date); }
    }
    let loanId = null;
    let instalmentNo = null;
    if (t.loan_id && t.instalment_no !== null && t.instalment_no !== undefined) {
      const lid = loanMap.get(String(t.loan_id));
      if (lid) { loanId = lid; instalmentNo = Math.round(num(t.instalment_no, 1)); }
    }
    let goalId = null;
    if (t.goal_id) goalId = goalMap.get(String(t.goal_id)) || null;
    const newId = uuidv7();
    const vals = {
      kind, date: String(t.date), account_id: accountId, to_account_id: toAccountId, category_id: categoryId,
      amount, currency, rate_to_base: rateToBase, base_amount: baseAmount,
      to_amount: kind === "transfer" ? toAmount : null,
      orig_amount: origAmount, orig_currency: origCurrency,
      member_id: memberId, note: String(t.note || ""), tag_ids: tagIds,
      parent_id: null, recurring_id: recurringId, occurrence_date: occurrenceDate,
      loan_id: loanId, instalment_no: instalmentNo, goal_id: goalId,
    };
    txIdMap.set(String(t.id), newId);
    staged.push({ oldAccountId: String(t.account_id), newId, vals, oldParentId: t.parent_id ? String(t.parent_id) : null });
  }
  for (const s of staged) {
    s.vals.parent_id = s.oldParentId ? (txIdMap.get(s.oldParentId) || null) : null;
    txPlan.push({ newId: s.newId, vals: s.vals });
  }
  addSkip("transactions", txSkipped, "transaksi tanpa referensi akun/kategori valid atau melanggar aturan v3 dilewati");

  // ---- Receipts (metadata only; binary files live outside the DB) ----
  const receiptsPlan = [];
  let receiptSkipped = 0;
  for (const r of srcReceipts) {
    const txId = txIdMap.get(String(r.tx_id));
    if (!txId) { receiptSkipped++; continue; }
    const mime = String(r.mime || "");
    const bytes = Math.round(num(r.bytes, 0));
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime) || bytes < 1 || bytes > 307200) { receiptSkipped++; continue; }
    receiptsPlan.push({
      newId: uuidv7(),
      vals: {
        tx_id: txId, mime, bytes, width: Math.round(num(r.width, 1)), height: Math.round(num(r.height, 1)),
        sha256: String(r.sha256 || ""),
      },
    });
  }
  addSkip("receipts", receiptSkipped, "struk tanpa transaksi induk atau metadata tidak valid dilewati");
  skipped.push({ table: "receipt_files", count: receiptsPlan.length, reason: "berkas biner struk tidak dibaca dari basis data v2; hanya metadata struk yang diimpor" });

  // ---- Ignored tables (counted, never imported) ----
  const knownIgnored = [
    ["activities", "riwayat aktivitas v2 tidak diimpor"],
    ["change_log", "log sinkronisasi v2 tidak diimpor"],
    ["applied_ops", "catatan idempotensi sinkronisasi v2 tidak diimpor"],
    ["drafts", "draf v2 tidak diimpor"],
  ];
  for (const [table, reason] of knownIgnored) {
    skipped.push({ table, count: tableExists(src, table) ? countRows(src, table) : 0, reason });
  }
  const importedTables = new Set(["ledgers", "members", "accounts", "categories", "tags", "budgets", "transactions", "receipts", "goals", "loans", "recurring", "card_statements", "settings", "currency_rates"]);
  for (const table of ["users", "schema_meta"]) {
    if (tableExists(src, table)) skipped.push({ table, count: countRows(src, table), reason: table === "users" ? "akun pengguna v2 tidak disalin; pemilik dipetakan ke pengguna v3" : "metadata skema v2 tidak diimpor" });
  }
  const allTables = /** @type {any[]} */ (src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()).map((r) => String(r.name));
  for (const table of allTables) {
    if (importedTables.has(table) || ["users", "schema_meta", "activities", "change_log", "applied_ops", "drafts"].includes(table)) continue;
    skipped.push({ table, count: countRows(src, table), reason: "tabel v2 tidak didukung/diimpor" });
  }

  return {
    ledgerId, name: cleanName, mode: internalMode,
    sourceLedgerId: oldLedgerId, sourceLedgerName: String(srcLedger.name || ""), sourceLedgerMode: String(srcLedger.mode || ""),
    ownerUserId, ownerEmail, ownerMemberId,
    ledgerVals: {
      name: cleanName, setup_completed_at: setupCompletedAt, logo: "", profile: {},
      approval_required: 0, approval_threshold: 0, review_threshold: 0,
    },
    ledgerExtra: { mode: internalMode, base_currency: baseCurrency, owner_user_id: ownerUserId },
    members: membersPlan,
    accounts: accountsPlan,
    categories: categoriesPlan,
    tags: tagsPlan,
    budgets: budgetsPlan,
    goals: goalsPlan,
    loans: loansPlan,
    recurring: recurringPlan,
    cardStatements: cardStatementsPlan,
    settings: settingsPlan,
    rates: ratesPlan,
    transactions: txPlan,
    receipts: receiptsPlan,
    skipped,
    warnings,
  };
}

/**
 * Write the plan inside the caller's transaction. Any error rolls everything back.
 * @param {DatabaseSync} db
 * @param {ReturnType<typeof buildPlan>} plan
 * @param {string} ledgerId
 * @param {string} now
 */
function applyPlan(db, plan, ledgerId, now) {
  const actor = plan.ownerMemberId;
  insertRow(db, "ledgers", ledgerId, ledgerId, plan.ledgerVals, null, now, plan.ledgerExtra);
  for (const m of plan.members) {
    insertRow(db, "members", ledgerId, m.newId, { display_name: m.displayName, colour: m.colour, sort: m.sort }, actor, now, { user_id: m.userId, role: m.role });
  }
  for (const a of plan.accounts) insertRow(db, "accounts", ledgerId, a.newId, a.vals, actor, now);
  for (const c of plan.categories) insertRow(db, "categories", ledgerId, c.newId, c.vals, actor, now);
  for (const t of plan.tags) insertRow(db, "tags", ledgerId, t.newId, t.vals, actor, now);
  for (const b of plan.budgets) insertRow(db, "budgets", ledgerId, b.newId, b.vals, actor, now);
  for (const g of plan.goals) insertRow(db, "goals", ledgerId, g.newId, g.vals, actor, now);
  for (const l of plan.loans) insertRow(db, "loans", ledgerId, l.newId, l.vals, actor, now);
  for (const r of plan.recurring) insertRow(db, "recurring", ledgerId, r.newId, r.vals, actor, now);
  for (const s of plan.cardStatements) insertRow(db, "card_statements", ledgerId, s.newId, s.vals, actor, now);
  for (const s of plan.settings) insertRow(db, "settings", ledgerId, s.id, s.vals, actor, now);
  const rateStmt = db.prepare(
    "INSERT OR REPLACE INTO currency_rates (ledger_id, date, code, rate, source, fetched_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  for (const r of plan.rates) rateStmt.run(ledgerId, r.date, r.code, r.rate, r.source, r.fetched_at, actor);
  for (const t of plan.transactions) insertRow(db, "transactions", ledgerId, t.newId, t.vals, actor, now, { approval_status: "approved" });
  for (const r of plan.receipts) insertRow(db, "receipts", ledgerId, r.newId, r.vals, actor, now);
}
