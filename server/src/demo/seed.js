// @ts-check
// Demo data seeder for Bendahara v3.
//
// CLI: node server/src/cli.js seed-demo <email-or-username> [--mode all|personal|couple|business] [--reset]
//
// Safe by design:
// - Only works on an existing user (registered through the app / API).
// - Personal space: seeds only when it is empty, or when it was previously seeded by this tool
//   and --reset is given. A personal space with non-demo data is never cleared.
// - Couple / Business demo spaces: located by their fixed names ("Demo Rumah Tangga" /
//   "Demo Bisnis") and owned by the user. Other spaces are never touched.
// - Every seeded space gets two ledger settings:
//     L:demo_seeded = "1"               -> default re-runs skip the space (no duplicates)
//     L:demo_ids    = { entity: [ids] } -> --reset removes exactly these demo-owned rows
// - All data is synthetic (no real names, emails, phones or addresses) and dates are relative
//   to the server's local "today" so the demo always looks current.
import { withTx } from "../db/db.js";
import { getRaw, insertRow, tombstoneRow, updateRow } from "../db/store.js";
import {
  createSpace, ensurePersonalSpace, ensurePriveCategories, memberColourForIndex, purgeLedger, updateLedger,
} from "../v3/spaces.js";
import { uuidv7 } from "../domain/uuid.js";
import { addDays, addMonths, lastDayOfMonth, todayIn } from "../domain/date.js";
import { splitPayment, schedule as loanSchedule } from "../domain/loan.js";
import { BADGES, computeStreaks } from "../v3/features/gamification.js";
import { todayFor } from "../api/data.js";
import { DEFAULT_CATEGORIES } from "../domain/seed-categories.js";

export const DEMO_MODES = ["all", "personal", "couple", "business"];
export const DEMO_SPACE_NAMES = { couple: "Demo Rumah Tangga", business: "Demo Bisnis" };
export const DEMO_MARKER_KEY = "demo_seeded";
export const DEMO_IDS_KEY = "demo_ids";
const MODE_INTERNAL = { personal: "single", couple: "household", business: "organisation" };
const DEFAULT_CATEGORY_COUNT = DEFAULT_CATEGORIES.reduce((n, c) => n + 1 + c.children.length, 0);
const ACTIVITY_DAYS = 32;

const pad2 = (n) => String(n).padStart(2, "0");
const monthOf = (date) => String(date).slice(0, 7);
const monthStart = (date) => monthOf(date) + "-01";
const round500 = (n) => Math.max(500, Math.round(n / 500) * 500);
const daysAgoIso = (now, days) => new Date(Date.parse(now) - days * 86400000).toISOString();

/**
 * Parse CLI arguments for seed-demo.
 * @param {string[]} args
 * @returns {{identifier: string, mode: string, reset: boolean}}
 */
export function parseSeedDemoArgs(args) {
  const usage = "usage: cli.js seed-demo <email-or-username> [--mode all|personal|couple|business] [--reset]";
  let identifier = "";
  let mode = "all";
  let reset = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--reset") { reset = true; continue; }
    if (a === "--mode") {
      const v = args[++i];
      if (!v || v.startsWith("--")) throw new Error(usage);
      mode = v;
      continue;
    }
    if (a.startsWith("--mode=")) { mode = a.slice("--mode=".length); continue; }
    if (a.startsWith("-")) throw new Error("unknown option: " + a + " (" + usage + ")");
    if (!identifier) { identifier = a; continue; }
    throw new Error("unexpected argument: " + a + " (" + usage + ")");
  }
  if (!identifier) throw new Error(usage);
  if (!DEMO_MODES.includes(mode)) throw new Error("invalid mode: " + mode + " (expected all, personal, couple, or business)");
  return { identifier, mode, reset };
}

// ---------------------------------------------------------------------------
// Small DB helpers
// ---------------------------------------------------------------------------

/** @param {any} db @param {string} ledgerId @param {string} key */
function readSetting(db, ledgerId, key) {
  const row = /** @type {any} */ (db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ? AND deleted_at IS NULL").get(ledgerId, "L:" + key));
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

/** @param {any} db @param {string} ledgerId @param {string} key @param {unknown} value @param {string} memberId @param {string} now */
function writeSetting(db, ledgerId, key, value, memberId, now) {
  const id = "L:" + key;
  const existing = getRaw(db, "settings", ledgerId, id);
  const vals = { member_id: null, key, value };
  if (existing) updateRow(db, "settings", ledgerId, id, vals, memberId, now);
  else insertRow(db, "settings", ledgerId, id, vals, memberId, now);
}

/** Insert or revive a deterministic-id row (budgets, card statements, settings). */
function upsertEntity(db, entity, ledgerId, id, vals, memberId, now) {
  const existing = getRaw(db, entity, ledgerId, id);
  if (existing) return updateRow(db, entity, ledgerId, id, vals, memberId, now);
  return insertRow(db, entity, ledgerId, id, vals, memberId, now);
}

/** Update a live row by patching only the given fields (full replacement under the hood). */
function patchEntity(db, entity, ledgerId, id, patch, memberId, now) {
  const raw = getRaw(db, entity, ledgerId, id);
  if (!raw) throw new Error("seed-demo: row not found " + entity + "/" + id);
  return updateRow(db, entity, ledgerId, id, { ...raw, ...patch }, memberId, now);
}

function emptyIds() {
  return /** @type {Record<string, any[]>} */ ({
    accounts: [], categories: [], tags: [], transactions: [], budgets: [], recurring: [], goals: [], loans: [],
    card_statements: [], assets: [], investments: [], investment_trades: [], dca_plans: [],
    schedule_events: [], journal_entries: [], info_items: [], simulations: [],
  });
}

function track(ids, entity, id) {
  if (!ids[entity]) ids[entity] = [];
  ids[entity].push(id);
  return id;
}

/** @param {string} monthKey @param {number} day @param {string} today */
function dateInMonth(monthKey, day, today) {
  const [y, m] = monthKey.split("-").map(Number);
  const last = lastDayOfMonth(y, m);
  let d = monthKey + "-" + pad2(Math.min(Math.max(1, day), last));
  if (d > today) d = today;
  if (d.slice(0, 7) !== monthKey) d = monthKey + "-01";
  return d;
}

/** @param {number} statementDay @param {string} today */
function cardLastClose(statementDay, today) {
  const [ty, tm] = today.split("-").map(Number);
  for (let back = 0; back < 2; back++) {
    let mm = tm - back, yy = ty;
    if (mm < 1) { mm += 12; yy -= 1; }
    const sd = yy + "-" + pad2(mm) + "-" + pad2(Math.min(statementDay, lastDayOfMonth(yy, mm)));
    if (sd < today) return sd;
  }
  return null;
}

/** @param {string} lastClose @param {number} dueDay */
function cardDueDate(lastClose, dueDay) {
  let [ly, lm] = lastClose.split("-").map(Number);
  for (let i = 0; i < 4; i++) {
    const dd = ly + "-" + pad2(lm) + "-" + pad2(Math.min(dueDay, lastDayOfMonth(ly, lm)));
    if (dd > lastClose) return dd;
    lm += 1;
    if (lm === 13) { lm = 1; ly += 1; }
  }
  return lastClose;
}

/** Category maps for one ledger: top-level by name, child by "Parent/Child", system key by key. */
function categoryIndex(db, ledgerId) {
  const rows = /** @type {any[]} */ (db.prepare("SELECT * FROM categories WHERE ledger_id = ? AND deleted_at IS NULL").all(ledgerId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  /** @type {Map<string, any>} */
  const top = new Map();
  /** @type {Map<string, any>} */
  const child = new Map();
  /** @type {Map<string, any>} */
  const sys = new Map();
  for (const r of rows) {
    if (r.system_key) sys.set(r.system_key, r);
    if (!r.parent_id) top.set(r.name, r);
  }
  for (const r of rows) {
    if (!r.parent_id) continue;
    const p = byId.get(r.parent_id);
    if (p) child.set(p.name + "/" + r.name, r);
  }
  return {
    /** @param {string} path */
    id(path) {
      const c = path.includes("/") ? child.get(path) : top.get(path);
      if (!c) throw new Error("seed-demo: category not found: " + path);
      return c.id;
    },
    /** @param {string} key */
    system(key) {
      const c = sys.get(key);
      if (!c) throw new Error("seed-demo: system category not found: " + key);
      return c;
    },
  };
}

function addAccount(db, ctx, vals) {
  const id = uuidv7();
  insertRow(db, "accounts", ctx.ledgerId, id, {
    currency: "IDR", opening_balance: 0, owner_member_id: null, include_in_total: 1,
    credit_limit: null, limit_group: null, statement_day: null, due_day: null, note: "", archived: 0, ...vals,
  }, ctx.memberId, ctx.now);
  track(ctx.ids, "accounts", id);
  return id;
}

function addTag(db, ctx, name, colour) {
  const id = uuidv7();
  insertRow(db, "tags", ctx.ledgerId, id, { name, colour }, ctx.memberId, ctx.now);
  track(ctx.ids, "tags", id);
  return id;
}

function addCategory(db, ctx, vals) {
  const id = uuidv7();
  insertRow(db, "categories", ctx.ledgerId, id, {
    parent_id: null, icon: "circle-ellipsis", colour: "cat-0", system_key: null, budget_group: null, archived: 0, ...vals,
  }, ctx.memberId, ctx.now);
  track(ctx.ids, "categories", id);
  return id;
}

/**
 * Insert a synthetic IDR transaction. For transfers pass toAccountId; for expense/income pass categoryId.
 */
function addTx(db, ctx, input) {
  const id = uuidv7();
  const isTransfer = input.kind === "transfer";
  const amount = Number(input.amount);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("seed-demo: bad tx amount");
  const memberId = input.memberId || ctx.memberId;
  const vals = {
    kind: input.kind, date: input.date, account_id: input.accountId,
    to_account_id: isTransfer ? input.toAccountId : null,
    category_id: isTransfer ? null : (input.categoryId || null),
    amount, currency: "IDR", rate_to_base: 1, base_amount: amount,
    to_amount: isTransfer ? amount : null,
    orig_amount: null, orig_currency: null,
    member_id: memberId,
    note: input.note || "",
    tag_ids: input.tagIds || [],
    parent_id: input.parentId || null,
    recurring_id: null, occurrence_date: null,
    loan_id: input.loanId || null, instalment_no: input.instalmentNo ?? null,
    goal_id: input.goalId || null,
  };
  const extra = /** @type {Record<string, unknown>} */ ({ approval_status: input.approvalStatus || "approved" });
  if (input.approvalStatus === "rejected") {
    extra.approved_by = input.approvedBy || ctx.memberId;
    extra.approved_at = input.approvedAt || ctx.now;
    extra.rejection_reason = input.rejectionReason || "";
  }
  if (input.seenBy) extra.seen_by = JSON.stringify(input.seenBy);
  if (input.appreciatedBy) extra.appreciated_by = JSON.stringify(input.appreciatedBy);
  insertRow(db, "transactions", ctx.ledgerId, id, vals, input.createdBy || memberId, input.at || ctx.now, extra);
  track(ctx.ids, "transactions", id);
  return id;
}

function addBudget(db, ctx, categoryId, month, amount) {
  const id = "bud:" + categoryId + ":" + month;
  upsertEntity(db, "budgets", ctx.ledgerId, id, { category_id: categoryId, month, amount, carry_over: 0, start_month: null }, ctx.memberId, ctx.now);
  track(ctx.ids, "budgets", id);
  return id;
}

function addGoal(db, ctx, vals, createdAt) {
  const id = uuidv7();
  insertRow(db, "goals", ctx.ledgerId, id, {
    target_date: null, account_id: null, initial_amount: 0, icon: "target", colour: "cat-2", achieved_at: null, archived: 0, ...vals,
  }, ctx.memberId, createdAt || ctx.now);
  track(ctx.ids, "goals", id);
  return id;
}

function addRecurring(db, ctx, vals) {
  const id = uuidv7();
  insertRow(db, "recurring", ctx.ledgerId, id, {
    to_account_id: null, category_id: null, member_id: ctx.memberId, note: "", freq: "monthly", interval: 1,
    day_of_month: null, weekday: null, month_of_year: null, end_date: null, remind_days: 3, skipped_dates: [], active: 1, ...vals,
  }, ctx.memberId, ctx.now);
  track(ctx.ids, "recurring", id);
  return id;
}

function addLoan(db, ctx, vals) {
  const id = uuidv7();
  insertRow(db, "loans", ctx.ledgerId, id, {
    annual_rate: 0, method: "none", term_months: null, instalment: null, first_instalment_no: 1, pay_account_id: null,
    note: "", closed_at: null, ...vals,
  }, ctx.memberId, ctx.now);
  track(ctx.ids, "loans", id);
  return id;
}

function addAsset(db, ctx, vals) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO assets (id, ledger_id, kind, name, category, icon, colour, purchase_value, purchase_date, current_value, depreciation_method, depreciation_rate, useful_life_months, ownership_share, liability_account_id, note, created_by, created_at, updated_at) VALUES (?, ?, 'fixed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.name, vals.category || "lainnya", vals.icon || "box", vals.colour || "cat-3",
    vals.purchase_value, vals.purchase_date, vals.current_value ?? null, vals.depreciation_method || "straight_line",
    vals.depreciation_rate ?? 0, vals.useful_life_months ?? null, vals.ownership_share ?? 100,
    vals.liability_account_id ?? null, vals.note || "", ctx.memberId, ctx.now, ctx.now
  );
  track(ctx.ids, "assets", id);
  return id;
}

function addInvestment(db, ctx, vals) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO investments (id, ledger_id, type, symbol, name, unit, price_source, quantity, avg_cost, current_price, price_updated_at, target_pct, account_id, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.type, vals.symbol, vals.name, vals.unit || "unit", vals.price_source || "manual",
    vals.quantity, vals.avg_cost, vals.current_price ?? null, vals.current_price == null ? null : ctx.now,
    vals.target_pct ?? null, vals.account_id ?? null, vals.note || "", ctx.memberId, ctx.now, ctx.now
  );
  track(ctx.ids, "investments", id);
  return id;
}

function addTrade(db, ctx, investmentId, kind, date, quantity, price, amount, note) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO investment_trades (id, ledger_id, investment_id, kind, date, quantity, price, amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(id, ctx.ledgerId, investmentId, kind, date, quantity, price, amount, note || "", ctx.memberId, ctx.now, ctx.now);
  track(ctx.ids, "investment_trades", id);
  return id;
}

function addDca(db, ctx, vals) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO dca_plans (id, ledger_id, investment_id, name, amount, frequency, day_of_month, weekday, active, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.investment_id ?? null, vals.name, vals.amount, vals.frequency,
    vals.day_of_month ?? null, vals.weekday ?? null, vals.active ?? 1, vals.note || "", ctx.memberId, ctx.now, ctx.now
  );
  track(ctx.ids, "dca_plans", id);
  return id;
}

function addSchedule(db, ctx, vals) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO schedule_events (id, ledger_id, title, date, start_time, end_time, member_id, estimated_amount, note, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.title, vals.date, vals.start_time ?? null, vals.end_time ?? null,
    vals.member_id ?? null, vals.estimated_amount ?? 0, vals.note || "", ctx.memberId, ctx.now, ctx.now
  );
  track(ctx.ids, "schedule_events", id);
  return id;
}

function addJournal(db, ctx, vals, createdAt) {
  const id = uuidv7();
  db.prepare(
    "INSERT INTO journal_entries (id, ledger_id, title, body, visibility, author_member_id, prompt_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.title, vals.body || "", vals.visibility || "shared", vals.author_member_id || ctx.memberId,
    vals.prompt_key ?? null, createdAt || ctx.now, createdAt || ctx.now
  );
  track(ctx.ids, "journal_entries", id);
  return id;
}

function addInfo(db, ctx, vals, updatedAt) {
  const id = uuidv7();
  const at = updatedAt || ctx.now;
  db.prepare(
    "INSERT INTO info_items (id, ledger_id, title, category, content, contact, visibility, owner_member_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.title, vals.category || "catatan", vals.content || "", vals.contact || "",
    vals.visibility || "shared", vals.owner_member_id || ctx.memberId, at, at
  );
  track(ctx.ids, "info_items", id);
  return id;
}

function addSimulation(db, ctx, vals, createdAt) {
  const id = uuidv7();
  const at = createdAt || ctx.now;
  db.prepare(
    "INSERT INTO simulations (id, ledger_id, title, months, option_a_label, option_a_upfront, option_a_monthly, option_b_label, option_b_upfront, option_b_monthly, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    id, ctx.ledgerId, vals.title, vals.months, vals.option_a_label, vals.option_a_upfront || 0, vals.option_a_monthly || 0,
    vals.option_b_label, vals.option_b_upfront || 0, vals.option_b_monthly || 0, ctx.memberId, at, at
  );
  track(ctx.ids, "simulations", id);
  return id;
}

function addSecondMember(db, ledgerId, actorMemberId, displayName, internalRole, now) {
  const id = uuidv7();
  insertRow(db, "members", ledgerId, id, { display_name: displayName, colour: memberColourForIndex(1), sort: 1 }, actorMemberId, now, { user_id: null, role: internalRole });
  return id;
}

// ---------------------------------------------------------------------------
// Space builders (each writes into ctx.ids)
// ---------------------------------------------------------------------------

function seedPersonalData(db, ctx) {
  const { ledgerId, memberId, ids, today, now } = ctx;
  const startDate = addMonths(today, -3);
  const cats = categoryIndex(db, ledgerId);
  const m = monthOf(today);
  const prev = monthOf(addMonths(today, -1));
  const prev2 = monthOf(addMonths(today, -2));

  // --- Accounts: reuse the default "Tunai" cash account, add bank/e-wallet/card/loan/savings ---
  const defaultCash = /** @type {any} */ (db.prepare(
    "SELECT * FROM accounts WHERE ledger_id = ? AND kind = 'cash' AND deleted_at IS NULL ORDER BY sort, id LIMIT 1"
  ).get(ledgerId));
  let tunaiId;
  if (defaultCash) {
    tunaiId = defaultCash.id;
    patchEntity(db, "accounts", ledgerId, tunaiId, { opening_balance: 1_250_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 }, memberId, now);
  } else {
    tunaiId = addAccount(db, ctx, { name: "Tunai", kind: "cash", opening_balance: 1_250_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 });
  }
  const bankId = addAccount(db, ctx, { name: "Bank", kind: "bank", opening_balance: 12_500_000, opening_date: startDate, icon: "landmark", colour: "cat-3", sort: 1 });
  const ewalletId = addAccount(db, ctx, { name: "Dompet Digital", kind: "ewallet", opening_balance: 850_000, opening_date: startDate, icon: "smartphone", colour: "cat-5", sort: 2 });
  const cardId = addAccount(db, ctx, {
    name: "Kartu Kredit", kind: "credit_card", opening_balance: 0, opening_date: startDate, icon: "credit-card", colour: "cat-8",
    credit_limit: 15_000_000, statement_day: 5, due_day: 20, min_payment_pct: 10, min_payment_floor: 50_000, sort: 3,
  });
  const loanAcctId = addAccount(db, ctx, { name: "Pinjaman Bank", kind: "loan_payable", opening_balance: -12_000_000, opening_date: startDate, icon: "landmark", colour: "cat-6", sort: 4, note: "Pinjaman kendaraan (demo)" });
  const savingsId = addAccount(db, ctx, { name: "Tabungan", kind: "bank", opening_balance: 6_500_000, opening_date: startDate, icon: "piggy-bank", colour: "cat-2", sort: 5 });

  // --- Tags ---
  const tagKeluarga = addTag(db, ctx, "Keluarga", "cat-3");
  const tagKantor = addTag(db, ctx, "Kantor", "cat-5");
  const tagLiburan = addTag(db, ctx, "Liburan", "cat-10");
  const tagHarian = addTag(db, ctx, "Harian", "cat-1");

  // --- Budgets (current cycle + previous cycle) ---
  const budgetSpecs = [
    ["Makan & Minum", 900_000],
    ["Transportasi", 320_000],
    ["Belanja Dapur", 1_500_000],
    ["Tagihan & Utilitas", 1_000_000],
    ["Hiburan & Liburan", 400_000],
    ["Rumah", 2_600_000],
  ];
  for (const mk of [prev, m]) {
    for (const [name, amount] of budgetSpecs) addBudget(db, ctx, cats.id(name), mk, amount);
  }

  // --- Goals ---
  const goalCreated = startDate + "T12:00:00.000Z";
  const goalDanaDarurat = addGoal(db, ctx, {
    name: "Dana Darurat", target_amount: 15_000_000, target_date: addMonths(today, 8), account_id: savingsId,
    initial_amount: 0, icon: "shield", colour: "cat-2", sort: 0,
  }, goalCreated);
  const goalLiburan = addGoal(db, ctx, {
    name: "Liburan Bali", target_amount: 5_000_000, target_date: addMonths(today, 5), account_id: null,
    initial_amount: 1_250_000, icon: "palmtree", colour: "cat-10", sort: 1,
  }, goalCreated);
  addGoal(db, ctx, {
    name: "Dana Darurat Awal", target_amount: 2_000_000, target_date: null, account_id: null,
    initial_amount: 2_000_000, icon: "target", colour: "cat-2", sort: 2,
    achieved_at: addDays(today, -40) + "T12:00:00.000Z",
  }, addDays(today, -70) + "T12:00:00.000Z");

  // --- Recurring bills ---
  addRecurring(db, ctx, { name: "Gaji", kind: "income", amount: 8_500_000, account_id: bankId, category_id: cats.id("Gaji"), freq: "monthly", day_of_month: 1, start_date: startDate, member_id: memberId });
  addRecurring(db, ctx, { name: "Sewa Rumah", kind: "expense", amount: 2_500_000, account_id: bankId, category_id: cats.id("Rumah/Sewa"), freq: "monthly", day_of_month: 2, start_date: startDate, member_id: memberId });
  addRecurring(db, ctx, { name: "Listrik", kind: "expense", amount: 350_000, account_id: bankId, category_id: cats.id("Tagihan & Utilitas/Listrik"), freq: "monthly", day_of_month: 5, start_date: startDate, member_id: memberId });
  addRecurring(db, ctx, { name: "Internet", kind: "expense", amount: 300_000, account_id: bankId, category_id: cats.id("Tagihan & Utilitas/Internet"), freq: "monthly", day_of_month: 10, start_date: startDate, member_id: memberId });
  addRecurring(db, ctx, { name: "Langganan Digital", kind: "expense", amount: 120_000, account_id: cardId, category_id: cats.id("Hiburan & Liburan/Langganan digital"), freq: "monthly", day_of_month: 15, start_date: startDate, member_id: memberId });
  addRecurring(db, ctx, { name: "Tabungan Otomatis", kind: "transfer", amount: 500_000, account_id: bankId, to_account_id: savingsId, freq: "monthly", day_of_month: 3, start_date: startDate, member_id: memberId });

  // --- Loan with two/three paid instalments ---
  const loanStart = startDate;
  const loanId = addLoan(db, ctx, {
    account_id: loanAcctId, direction: "payable", counterparty: "Bank Demo", principal: 12_000_000, annual_rate: 9.5,
    method: "annuity", term_months: 24, instalment: null, due_day: 10, start_date: loanStart, first_instalment_no: 1,
    pay_account_id: bankId, note: "Pinjaman kendaraan (demo)",
  });
  const loanObj = {
    id: loanId, account_id: loanAcctId, direction: "payable", principal: 12_000_000, annual_rate: 9.5, method: "annuity",
    term_months: 24, instalment: null, due_day: 10, start_date: loanStart, first_instalment_no: 1, closed_at: null, deleted_at: null,
  };
  const feeCat = cats.system("fee").id;
  for (const row of loanSchedule(loanObj, [], today)) {
    if (row.dueDate > today || row.k > 3) continue;
    const split = splitPayment(loanObj, row.k, row.instalment);
    const mainId = addTx(db, ctx, {
      kind: "transfer", date: row.dueDate, accountId: bankId, toAccountId: loanAcctId, amount: split.principal,
      note: "Cicilan #" + row.k + " Bank Demo", loanId, instalmentNo: row.k, memberId, tagIds: [tagHarian],
    });
    if (split.interest > 0) {
      addTx(db, ctx, {
        kind: "expense", date: row.dueDate, accountId: bankId, categoryId: feeCat, amount: split.interest,
        note: "Bunga Bank Demo #" + row.k, parentId: mainId, loanId, instalmentNo: row.k, memberId, tagIds: [tagHarian],
      });
    }
  }

  // --- Credit card activity + one statement + a partial payment ---
  addTx(db, ctx, {
    kind: "expense", date: dateInMonth(prev2, 12, today), accountId: cardId, categoryId: cats.id("Pakaian & Perawatan/Pakaian"),
    amount: 425_000, note: "Belanja online", memberId, tagIds: [tagHarian],
  });
  addTx(db, ctx, {
    kind: "expense", date: dateInMonth(prev, 12, today), accountId: cardId, categoryId: cats.id("Makan & Minum/Makan di luar"),
    amount: 240_000, note: "Makan malam keluarga", memberId, tagIds: [tagKeluarga],
  });
  addTx(db, ctx, {
    kind: "expense", date: dateInMonth(m, 15, today), accountId: cardId, categoryId: cats.id("Makan & Minum/Makan di luar"),
    amount: 320_000, note: "Makan malam", memberId, tagIds: [tagKeluarga],
  });
  addTx(db, ctx, {
    kind: "expense", date: dateInMonth(m, 15, today), accountId: cardId, categoryId: cats.id("Hiburan & Liburan/Langganan digital"),
    amount: 120_000, note: "Langganan digital", memberId, tagIds: [tagHarian],
  });
  const lastClose = cardLastClose(5, today);
  if (lastClose) {
    const statement = Number(/** @type {any} */ (db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE ledger_id = ? AND account_id = ? AND kind = 'expense' AND deleted_at IS NULL AND date <= ?"
    ).get(ledgerId, cardId, lastClose)).total) || 0;
    if (statement > 0) {
      const statementId = "cs:" + cardId + ":" + lastClose;
      upsertEntity(db, "card_statements", ledgerId, statementId, {
        account_id: cardId, period_end: lastClose, amount: statement,
        min_payment: Math.min(statement, Math.max(Math.round(statement * 0.1), 50_000)),
        due_date: cardDueDate(lastClose, 20),
      }, memberId, now);
      track(ids, "card_statements", statementId);
      const payDate = addDays(lastClose, 1) <= today ? addDays(lastClose, 1) : today;
      const payAmount = Math.min(300_000, statement);
      if (payAmount > 0) {
        addTx(db, ctx, {
          kind: "transfer", date: payDate, accountId: bankId, toAccountId: cardId, amount: payAmount,
          note: "Pembayaran kartu kredit", memberId, tagIds: [tagHarian],
        });
      }
    }
  }

  // --- Monthly template (current month + two previous months) ---
  const template = [
    { day: 1, kind: "income", cat: "Gaji", account: "bank", base: 8_500_000, note: "Gaji bulanan" },
    { day: 4, kind: "expense", cat: "Makan & Minum/Makan di luar", account: "ewallet", base: 85_000, note: "Makan siang", tags: [tagHarian] },
    { day: 11, kind: "expense", cat: "Makan & Minum/Makan di luar", account: "tunai", base: 120_000, note: "Makan siang", tags: [tagHarian] },
    { day: 18, kind: "expense", cat: "Makan & Minum/Makan di luar", account: "bank", base: 180_000, note: "Makan malam", tags: [tagKeluarga] },
    { day: 8, kind: "expense", cat: "Makan & Minum/Jajan & Kopi", account: "ewallet", base: 45_000, note: "Kopi", tags: [tagHarian] },
    { day: 15, kind: "expense", cat: "Makan & Minum/Jajan & Kopi", account: "ewallet", base: 55_000, note: "Kopi & camilan", tags: [tagHarian] },
    { day: 3, kind: "expense", cat: "Belanja Dapur/Pasar", account: "tunai", base: 450_000, note: "Belanja pasar", tags: [tagKeluarga] },
    { day: 13, kind: "expense", cat: "Belanja Dapur/Supermarket", account: "bank", base: 525_000, note: "Belanja supermarket", tags: [tagKeluarga] },
    { day: 6, kind: "expense", cat: "Transportasi/Bensin", account: "bank", base: 150_000, note: "Isi bensin" },
    { day: 20, kind: "expense", cat: "Transportasi/Bensin", account: "bank", base: 140_000, note: "Isi bensin" },
    { day: 9, kind: "expense", cat: "Transportasi/Ojek online", account: "ewallet", base: 38_000, note: "Ojek online", tags: [tagKantor] },
    { day: 14, kind: "expense", cat: "Transportasi/Parkir & Tol", account: "tunai", base: 25_000, note: "Parkir", tags: [tagKantor] },
    { day: 5, kind: "expense", cat: "Tagihan & Utilitas/Listrik", account: "bank", base: 350_000, note: "Token listrik" },
    { day: 10, kind: "expense", cat: "Tagihan & Utilitas/Internet", account: "bank", base: 300_000, note: "Internet rumah" },
    { day: 12, kind: "expense", cat: "Tagihan & Utilitas/Pulsa & Data", account: "ewallet", base: 75_000, note: "Pulsa & data" },
    { day: 2, kind: "expense", cat: "Rumah/Sewa", account: "bank", base: 2_500_000, note: "Sewa rumah" },
    { day: 5, kind: "expense", cat: "Tabungan & Investasi", account: "bank", base: 500_000, note: "Setoran investasi" },
    { day: 16, kind: "expense", cat: "Kesehatan/Obat", account: "tunai", base: 85_000, note: "Obat" },
    { day: 14, kind: "expense", cat: "Sosial & Ibadah/Donasi", account: "bank", base: 100_000, note: "Donasi" },
  ];
  const accountId = (/** @type {string} */ key) => (key === "tunai" ? tunaiId : key === "bank" ? bankId : key === "ewallet" ? ewalletId : cardId);
  for (const [off, factor] of [[-2, 0.85], [-1, 0.9], [0, 1]]) {
    const mk = monthOf(addMonths(today, off));
    for (const t of template) {
      addTx(db, ctx, {
        kind: t.kind, date: dateInMonth(mk, t.day, today), accountId: accountId(t.account), categoryId: cats.id(t.cat),
        amount: round500(t.base * factor), note: t.note, memberId, tagIds: t.tags || [],
      });
    }
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 3, today), accountId: bankId, toAccountId: savingsId, amount: round500(500_000 * factor), note: "Dana darurat", goalId: goalDanaDarurat, memberId, tagIds: [tagHarian] });
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 4, today), accountId: bankId, toAccountId: ewalletId, amount: round500(300_000 * factor), note: "Top up dompet digital", memberId, tagIds: [tagHarian] });
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 2, today), accountId: bankId, toAccountId: tunaiId, amount: round500(300_000 * factor), note: "Tarik tunai", memberId, tagIds: [tagHarian] });
  }
  addTx(db, ctx, { kind: "income", date: dateInMonth(prev, 25, today), accountId: bankId, categoryId: cats.id("Bonus & THR"), amount: 1_250_000, note: "Bonus proyek", memberId });
  addTx(db, ctx, { kind: "income", date: dateInMonth(m, 5, today), accountId: bankId, categoryId: cats.id("Bunga & Hasil"), amount: 35_000, note: "Bunga tabungan", memberId });
  addTx(db, ctx, { kind: "expense", date: dateInMonth(m, 21, today), accountId: bankId, categoryId: cats.id("Hiburan & Liburan/Liburan"), amount: 250_000, note: "Liburan akhir pekan", memberId, tagIds: [tagLiburan] });
  addTx(db, ctx, { kind: "income", date: dateInMonth(prev, 18, today), accountId: bankId, categoryId: cats.system("other_income").id, amount: 500_000, note: "Setoran Liburan Bali", goalId: goalLiburan, memberId });

  // --- Fixed assets ---
  addAsset(db, ctx, {
    name: "Laptop", category: "elektronik", icon: "laptop", colour: "cat-3", purchase_value: 15_000_000,
    purchase_date: addMonths(today, -10), depreciation_method: "straight_line", useful_life_months: 36, depreciation_rate: 0,
    ownership_share: 100, note: "Laptop kerja (demo)",
  });
  addAsset(db, ctx, {
    name: "Motor", category: "kendaraan", icon: "bike", colour: "cat-5", purchase_value: 22_000_000,
    purchase_date: addMonths(today, -24), depreciation_method: "declining", useful_life_months: null, depreciation_rate: 12,
    ownership_share: 100, note: "Motor harian (demo)",
  });
  addAsset(db, ctx, {
    name: "Smartphone", category: "elektronik", icon: "smartphone", colour: "cat-7", purchase_value: 6_000_000,
    purchase_date: addMonths(today, -6), depreciation_method: "straight_line", useful_life_months: 24, depreciation_rate: 0,
    ownership_share: 100, note: "Ponsel (demo)",
  });

  // --- Investments, trades, DCA, allocation targets ---
  const stockId = addInvestment(db, ctx, {
    type: "stock", symbol: "DEMO", name: "Saham Demo Tbk", unit: "lembar", price_source: "manual",
    quantity: 100, avg_cost: 4550, current_price: 4850, target_pct: 40, account_id: bankId, note: "Saham contoh (demo)",
  });
  addTrade(db, ctx, stockId, "buy", dateInMonth(prev2, 10, today), 100, 4500, 450_000, "Pembelian awal");
  addTrade(db, ctx, stockId, "buy", dateInMonth(prev, 10, today), 20, 4800, 96_000, "Tambah posisi");
  addTrade(db, ctx, stockId, "sell", dateInMonth(m, 5, today), 20, 4900, 98_000, "Ambil sebagian untung");
  addTrade(db, ctx, stockId, "dividend", dateInMonth(m, 8, today), 0, 0, 25_000, "Dividen");

  const fundId = addInvestment(db, ctx, {
    type: "mutual_fund", symbol: "RDPU-DEMO", name: "Reksa Dana Pasar Uang Demo", unit: "unit", price_source: "manual",
    quantity: 2500, avg_cost: 1050, current_price: 1072, target_pct: 25, account_id: bankId, note: "Reksa dana contoh (demo)",
  });
  addTrade(db, ctx, fundId, "buy", dateInMonth(prev2, 12, today), 2500, 1050, 2_625_000, "Pembelian awal");

  const goldId = addInvestment(db, ctx, {
    type: "gold", symbol: "XAU", name: "Emas Batangan", unit: "gram", price_source: "manual",
    quantity: 5, avg_cost: 1_250_000, current_price: 1_320_000, target_pct: 20, account_id: null, note: "Emas fisik (demo)",
  });
  addTrade(db, ctx, goldId, "buy", dateInMonth(prev2, 15, today), 4, 1_230_000, 4_920_000, "Pembelian awal");
  addTrade(db, ctx, goldId, "buy", dateInMonth(prev, 15, today), 1, 1_330_000, 1_330_000, "Tambah 1 gram");

  const cryptoId = addInvestment(db, ctx, {
    type: "crypto", symbol: "DEMO", name: "Kripto Demo", unit: "koin", price_source: "manual",
    quantity: 0.01, avg_cost: 950_000_000, current_price: 1_020_000_000, target_pct: 15, account_id: null, note: "Kripto contoh (demo)",
  });
  addTrade(db, ctx, cryptoId, "buy", dateInMonth(prev2, 20, today), 0.01, 950_000_000, 9_500_000, "Pembelian awal");

  addDca(db, ctx, { investment_id: fundId, name: "DCA Reksa Dana Bulanan", amount: 500_000, frequency: "monthly", day_of_month: 5, active: 1, note: "Setoran rutin tanggal 5" });
  addDca(db, ctx, { investment_id: goldId, name: "DCA Emas Mingguan", amount: 100_000, frequency: "weekly", weekday: 1, active: 1, note: "Setoran rutin setiap Senin" });
  writeSetting(db, ledgerId, "investment_targets", { stock: 40, mutual_fund: 25, gold: 20, crypto: 15 }, memberId, now);

  // --- Settings ---
  writeSetting(db, ledgerId, "emergency_months", 6, memberId, now);
  writeSetting(db, ledgerId, "cycle_start_day", 1, memberId, now);
  writeSetting(db, ledgerId, "budget_method", "custom", memberId, now);
  writeSetting(db, ledgerId, "budget_groups_enabled", true, memberId, now);
}


function seedCoupleData(db, ctx) {
  const { ledgerId, memberId, ids, today, now } = ctx;
  const startDate = addMonths(today, -3);
  const cats = categoryIndex(db, ledgerId);
  const m = monthOf(today);
  const prev = monthOf(addMonths(today, -1));
  const prev2 = monthOf(addMonths(today, -2));
  const ownerId = memberId;
  const dewiId = addSecondMember(db, ledgerId, ownerId, "Dewi (Demo)", "member", now);

  // Owner reviews the other member's approved transactions >= Rp 500.000.
  updateLedger(db, ledgerId, { review_threshold: 500_000 }, ownerId, now);

  // --- Accounts (joint vs personal via owner_member_id) ---
  const defaultCash = /** @type {any} */ (db.prepare(
    "SELECT * FROM accounts WHERE ledger_id = ? AND kind = 'cash' AND deleted_at IS NULL ORDER BY sort, id LIMIT 1"
  ).get(ledgerId));
  let kasId;
  if (defaultCash) {
    kasId = defaultCash.id;
    patchEntity(db, "accounts", ledgerId, kasId, { opening_balance: 2_000_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 }, ownerId, now);
  } else {
    kasId = addAccount(db, ctx, { name: "Kas Bersama", kind: "cash", opening_balance: 2_000_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 });
  }
  const bankId = addAccount(db, ctx, { name: "Rekening Bersama", kind: "bank", opening_balance: 18_000_000, opening_date: startDate, icon: "landmark", colour: "cat-3", sort: 1, owner_member_id: null });
  const savingsId = addAccount(db, ctx, { name: "Tabungan Rumah", kind: "bank", opening_balance: 24_000_000, opening_date: startDate, icon: "piggy-bank", colour: "cat-2", sort: 2, owner_member_id: null });
  const ownerWalletId = addAccount(db, ctx, { name: "Dompet Pribadi", kind: "ewallet", opening_balance: 900_000, opening_date: startDate, icon: "smartphone", colour: "cat-5", sort: 3, owner_member_id: ownerId });
  const dewiWalletId = addAccount(db, ctx, { name: "Dompet Dewi", kind: "ewallet", opening_balance: 650_000, opening_date: startDate, icon: "smartphone", colour: "cat-8", sort: 4, owner_member_id: dewiId });
  const cardId = addAccount(db, ctx, {
    name: "Kartu Kredit Bersama", kind: "credit_card", opening_balance: 0, opening_date: startDate, icon: "credit-card", colour: "cat-9",
    credit_limit: 20_000_000, statement_day: 8, due_day: 25, min_payment_pct: 10, min_payment_floor: 50_000, sort: 5, owner_member_id: null,
  });

  // --- Tags ---
  const tagKeluarga = addTag(db, ctx, "Keluarga", "cat-3");
  const tagBelanja = addTag(db, ctx, "Belanja", "cat-1");
  const tagLiburan = addTag(db, ctx, "Liburan", "cat-10");

  // --- Budgets ---
  const budgetSpecs = [
    ["Makan & Minum", 900_000],
    ["Belanja Dapur", 2_000_000],
    ["Transportasi", 250_000],
    ["Tagihan & Utilitas", 1_200_000],
    ["Rumah", 500_000],
    ["Hiburan & Liburan", 750_000],
  ];
  for (const mk of [prev, m]) {
    for (const [name, amount] of budgetSpecs) addBudget(db, ctx, cats.id(name), mk, amount);
  }

  // --- Goals ---
  const goalCreated = startDate + "T12:00:00.000Z";
  const goalDarurat = addGoal(db, ctx, {
    name: "Dana Darurat", target_amount: 30_000_000, target_date: addMonths(today, 8), account_id: savingsId,
    initial_amount: 0, icon: "shield", colour: "cat-2", sort: 0,
  }, goalCreated);
  const goalLiburan = addGoal(db, ctx, {
    name: "Liburan Keluarga", target_amount: 8_000_000, target_date: addMonths(today, 6), account_id: null,
    initial_amount: 2_000_000, icon: "palmtree", colour: "cat-10", sort: 1,
  }, goalCreated);

  // --- Recurring bills ---
  addRecurring(db, ctx, { name: "Gaji", kind: "income", amount: 9_000_000, account_id: bankId, category_id: cats.id("Gaji"), freq: "monthly", day_of_month: 1, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Listrik", kind: "expense", amount: 450_000, account_id: bankId, category_id: cats.id("Tagihan & Utilitas/Listrik"), freq: "monthly", day_of_month: 5, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Internet", kind: "expense", amount: 350_000, account_id: bankId, category_id: cats.id("Tagihan & Utilitas/Internet"), freq: "monthly", day_of_month: 10, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Iuran Rumah", kind: "expense", amount: 500_000, account_id: bankId, category_id: cats.id("Rumah/Iuran lingkungan"), freq: "monthly", day_of_month: 3, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Langganan Digital", kind: "expense", amount: 150_000, account_id: cardId, category_id: cats.id("Hiburan & Liburan/Langganan digital"), freq: "monthly", day_of_month: 15, start_date: startDate, member_id: ownerId });

  // --- Credit card: old charges + statement + partial payment + current charges ---
  addTx(db, ctx, { kind: "expense", date: dateInMonth(prev2, 15, today), accountId: cardId, categoryId: cats.id("Pakaian & Perawatan/Pakaian"), amount: 350_000, note: "Belanja online", memberId: ownerId, tagIds: [tagBelanja] });
  addTx(db, ctx, { kind: "expense", date: dateInMonth(prev, 15, today), accountId: cardId, categoryId: cats.id("Pakaian & Perawatan/Pakaian"), amount: 350_000, note: "Belanja online", memberId: ownerId, tagIds: [tagBelanja] });
  addTx(db, ctx, { kind: "expense", date: dateInMonth(m, 10, today), accountId: cardId, categoryId: cats.id("Hiburan & Liburan/Langganan digital"), amount: 150_000, note: "Langganan digital", memberId: ownerId, tagIds: [tagLiburan] });
  const lastClose = cardLastClose(8, today);
  if (lastClose) {
    const statementAmount = Number(/** @type {any} */ (db.prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE ledger_id = ? AND account_id = ? AND kind = 'expense' AND deleted_at IS NULL AND date <= ?"
    ).get(ledgerId, cardId, lastClose)).total) || 0;
    if (statementAmount > 0) {
      const statementId = "cs:" + cardId + ":" + lastClose;
      upsertEntity(db, "card_statements", ledgerId, statementId, {
        account_id: cardId, period_end: lastClose, amount: statementAmount,
        min_payment: Math.min(statementAmount, Math.max(Math.round(statementAmount * 0.1), 50_000)),
        due_date: cardDueDate(lastClose, 25),
      }, ownerId, now);
      track(ids, "card_statements", statementId);
      const payDate = addDays(lastClose, 1) <= today ? addDays(lastClose, 1) : today;
      const payAmount = Math.min(200_000, statementAmount);
      if (payAmount > 0) {
        addTx(db, ctx, { kind: "transfer", date: payDate, accountId: bankId, toAccountId: cardId, amount: payAmount, note: "Pembayaran kartu kredit", memberId: ownerId, tagIds: [tagBelanja] });
      }
    }
  }

  // --- Monthly template (current + two previous months) ---
  for (const [off, factor] of [[-2, 0.85], [-1, 0.9], [0, 1]]) {
    const mk = monthOf(addMonths(today, off));
    const amt = (/** @type {number} */ base) => round500(base * factor);
    // Income: both partners. Dewi's rows are marked seen by the owner so only the pending review item shows up.
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 1, today), accountId: bankId, categoryId: cats.id("Gaji"), amount: amt(9_000_000), note: "Gaji bulanan", memberId: ownerId, createdBy: ownerId });
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 1, today), accountId: bankId, categoryId: cats.id("Gaji"), amount: amt(6_500_000), note: "Gaji bulanan", memberId: dewiId, createdBy: dewiId, seenBy: [ownerId] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 3, today), accountId: kasId, categoryId: cats.id("Belanja Dapur/Pasar"), amount: amt(600_000), note: "Belanja pasar", memberId: ownerId, tagIds: [tagBelanja, tagKeluarga] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 14, today), accountId: bankId, categoryId: cats.id("Belanja Dapur/Supermarket"), amount: amt(750_000), note: "Belanja supermarket", memberId: ownerId, tagIds: [tagBelanja, tagKeluarga] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 6, today), accountId: ownerWalletId, categoryId: cats.id("Makan & Minum/Makan di luar"), amount: amt(200_000), note: "Makan siang", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 15, today), accountId: bankId, categoryId: cats.id("Makan & Minum/Makan di luar"), amount: amt(250_000), note: "Makan malam", memberId: ownerId, tagIds: [tagKeluarga] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 21, today), accountId: dewiWalletId, categoryId: cats.id("Makan & Minum/Makan di luar"), amount: amt(180_000), note: "Makan siang", memberId: dewiId, createdBy: dewiId, seenBy: [ownerId] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 9, today), accountId: ownerWalletId, categoryId: cats.id("Makan & Minum/Jajan & Kopi"), amount: amt(90_000), note: "Kopi", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 19, today), accountId: dewiWalletId, categoryId: cats.id("Makan & Minum/Jajan & Kopi"), amount: amt(80_000), note: "Kopi & camilan", memberId: dewiId, createdBy: dewiId, seenBy: [ownerId] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 5, today), accountId: bankId, categoryId: cats.id("Transportasi/Bensin"), amount: amt(200_000), note: "Isi bensin", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 11, today), accountId: ownerWalletId, categoryId: cats.id("Transportasi/Ojek online"), amount: amt(60_000), note: "Ojek online", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 17, today), accountId: kasId, categoryId: cats.id("Transportasi/Parkir & Tol"), amount: amt(40_000), note: "Parkir", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 5, today), accountId: bankId, categoryId: cats.id("Tagihan & Utilitas/Listrik"), amount: amt(450_000), note: "Token listrik", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 10, today), accountId: bankId, categoryId: cats.id("Tagihan & Utilitas/Internet"), amount: amt(350_000), note: "Internet rumah", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 8, today), accountId: bankId, categoryId: cats.id("Tagihan & Utilitas/Air"), amount: amt(150_000), note: "Tagihan air", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 12, today), accountId: ownerWalletId, categoryId: cats.id("Tagihan & Utilitas/Pulsa & Data"), amount: amt(100_000), note: "Pulsa & data", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 4, today), accountId: bankId, categoryId: cats.id("Rumah/Iuran lingkungan"), amount: amt(150_000), note: "Iuran lingkungan", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 20, today), accountId: bankId, categoryId: cats.id("Rumah/Perbaikan"), amount: amt(300_000), note: "Perbaikan rumah", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 16, today), accountId: kasId, categoryId: cats.id("Kesehatan/Obat"), amount: amt(120_000), note: "Obat", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 18, today), accountId: kasId, categoryId: cats.id("Sosial & Ibadah/Kondangan"), amount: amt(250_000), note: "Kondangan", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 7, today), accountId: bankId, categoryId: cats.id("Sosial & Ibadah/Donasi"), amount: amt(100_000), note: "Donasi", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 22, today), accountId: bankId, categoryId: cats.id("Hiburan & Liburan/Liburan"), amount: amt(400_000), note: "Liburan akhir pekan", memberId: ownerId, tagIds: [tagLiburan] });
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 3, today), accountId: bankId, toAccountId: savingsId, amount: amt(1_000_000), note: "Dana darurat", goalId: goalDarurat, memberId: ownerId });
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 2, today), accountId: bankId, toAccountId: ownerWalletId, amount: amt(400_000), note: "Top up dompet pribadi", memberId: ownerId });
    addTx(db, ctx, { kind: "transfer", date: dateInMonth(mk, 2, today), accountId: bankId, toAccountId: dewiWalletId, amount: amt(350_000), note: "Top up dompet Dewi", memberId: ownerId });
  }
  addTx(db, ctx, { kind: "income", date: dateInMonth(m, 5, today), accountId: bankId, categoryId: cats.id("Bunga & Hasil"), amount: 40_000, note: "Bunga tabungan", memberId: ownerId });
  addTx(db, ctx, { kind: "income", date: dateInMonth(prev, 18, today), accountId: bankId, categoryId: cats.system("other_income").id, amount: 500_000, note: "Setoran Liburan Keluarga", goalId: goalLiburan, memberId: ownerId });

  // Pending review item created by the second member (above threshold, not yet seen by owner).
  const reviewDate = addDays(today, -2) >= monthStart(today) ? addDays(today, -2) : today;
  addTx(db, ctx, {
    kind: "expense", date: reviewDate, accountId: bankId, categoryId: cats.id("Pendidikan"), amount: 3_250_000,
    note: "Biaya sekolah semester", memberId: dewiId, createdBy: dewiId,
  });

  // --- Shared schedule (some events this week) ---
  addSchedule(db, ctx, { title: "Bayar Listrik", date: addDays(today, 2), start_time: "09:00", end_time: "09:30", member_id: ownerId, estimated_amount: 450_000, note: "Token listrik" });
  addSchedule(db, ctx, { title: "Arisan Keluarga", date: addDays(today, 5), start_time: "19:00", end_time: "21:00", member_id: dewiId, estimated_amount: 300_000, note: "Iuran arisan" });
  addSchedule(db, ctx, { title: "Kontrol Kesehatan", date: addDays(today, 9), start_time: "10:00", end_time: "11:00", member_id: ownerId, estimated_amount: 150_000, note: "Pemeriksaan rutin" });
  addSchedule(db, ctx, { title: "Rencana Liburan", date: addDays(today, 20), start_time: "19:30", end_time: "20:30", member_id: null, estimated_amount: 2_000_000, note: "Diskusi rencana liburan" });

  // --- Journal (shared + one private to the owner) ---
  addJournal(db, ctx, { title: "Rencana bulan ini", body: "Catat target belanja, sisihkan dana darurat, dan kurangi makan di luar.", visibility: "shared", author_member_id: ownerId, prompt_key: "monthly_plan" }, daysAgoIso(now, 6));
  addJournal(db, ctx, { title: "Catatan belanja mingguan", body: "Beras, sayur, telur, dan kebutuhan dapur lain sudah dibeli di pasar.", visibility: "shared", author_member_id: dewiId }, daysAgoIso(now, 3));
  addJournal(db, ctx, { title: "Catatan pribadi", body: "Ide hadiah ulang tahun dan rencana kejutan kecil (hanya terlihat oleh pemilik catatan).", visibility: "private", author_member_id: ownerId }, daysAgoIso(now, 1));

  // --- Info vault (shared items + one private to the owner) ---
  addInfo(db, ctx, { title: "Kontak Darurat", category: "kontak", content: "Hubungi keluarga terdekat di nomor contoh 000-0000.", contact: "Keluarga Demo", visibility: "shared", owner_member_id: ownerId }, daysAgoIso(now, 2));
  addInfo(db, ctx, { title: "Daftar Belanja Bulanan", category: "catatan", content: "Beras, minyak, telur, sayur, buah, dan perlengkapan kebersihan.", contact: "", visibility: "shared", owner_member_id: dewiId }, daysAgoIso(now, 4));
  addInfo(db, ctx, { title: "Kata Sandi WiFi Rumah", category: "akun", content: "SSID: RumahDemo / Sandi: contoh-sandi-123", contact: "", visibility: "private", owner_member_id: ownerId }, daysAgoIso(now, 1));

  // --- Decision simulations ---
  addSimulation(db, ctx, {
    title: "Beli Mobil vs Sewa", months: 60,
    option_a_label: "Beli mobil bekas", option_a_upfront: 150_000_000, option_a_monthly: 1_200_000,
    option_b_label: "Sewa mobil bulanan", option_b_upfront: 3_000_000, option_b_monthly: 4_500_000,
  }, daysAgoIso(now, 5));
  addSimulation(db, ctx, {
    title: "Renovasi Dapur vs Pindah", months: 24,
    option_a_label: "Renovasi dapur", option_a_upfront: 25_000_000, option_a_monthly: 500_000,
    option_b_label: "Pindah kontrakan lebih besar", option_b_upfront: 8_000_000, option_b_monthly: 3_000_000,
  }, daysAgoIso(now, 2));

  // --- Settings ---
  writeSetting(db, ledgerId, "emergency_months", 6, ownerId, now);
  writeSetting(db, ledgerId, "cycle_start_day", 1, ownerId, now);
}


function seedBusinessData(db, ctx) {
  const { ledgerId, memberId, ids, today, now, personal } = ctx;
  const startDate = addMonths(today, -3);
  const cats = categoryIndex(db, ledgerId);
  const m = monthOf(today);
  const prev = monthOf(addMonths(today, -1));
  const prev2 = monthOf(addMonths(today, -2));
  const ownerId = memberId;
  const bimaId = addSecondMember(db, ledgerId, ownerId, "Bima (Demo)", "admin", now); // internal admin = public Manager

  // Business profile + approval workflow (owner approves manager transactions above Rp 1.000.000).
  updateLedger(db, ledgerId, {
    profile: {
      business_type: "Perdagangan",
      address: "Alamat contoh, Kota Demo",
      phone: "000-0000",
      website: "https://example.invalid",
      description: "Usaha demo untuk Bendahara (data sintetis).",
    },
    approval_required: 1,
    approval_threshold: 1_000_000,
  }, ownerId, now);

  // --- Accounts ---
  const defaultCash = /** @type {any} */ (db.prepare(
    "SELECT * FROM accounts WHERE ledger_id = ? AND kind = 'cash' AND deleted_at IS NULL ORDER BY sort, id LIMIT 1"
  ).get(ledgerId));
  let kasId;
  if (defaultCash) {
    kasId = defaultCash.id;
    patchEntity(db, "accounts", ledgerId, kasId, { opening_balance: 3_000_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 }, ownerId, now);
  } else {
    kasId = addAccount(db, ctx, { name: "Kas Usaha", kind: "cash", opening_balance: 3_000_000, opening_date: startDate, icon: "wallet", colour: "cat-3", sort: 0 });
  }
  const bankId = addAccount(db, ctx, { name: "Bank Usaha", kind: "bank", opening_balance: 40_000_000, opening_date: startDate, icon: "landmark", colour: "cat-3", sort: 1 });
  const walletId = addAccount(db, ctx, { name: "Dompet Digital Usaha", kind: "ewallet", opening_balance: 2_500_000, opening_date: startDate, icon: "smartphone", colour: "cat-5", sort: 2 });

  // --- Business-specific categories (synthetic; added on top of the default seed) ---
  let sort = Number(/** @type {any} */ (db.prepare("SELECT COALESCE(MAX(sort), 0) AS n FROM categories WHERE ledger_id = ?").get(ledgerId)).n) + 1;
  const penjualanId = addCategory(db, ctx, { kind: "income", name: "Penjualan", icon: "store", colour: "cat-7", sort: sort++ });
  const jasaId = addCategory(db, ctx, { kind: "income", name: "Jasa", icon: "briefcase", colour: "cat-2", sort: sort++ });
  const stokId = addCategory(db, ctx, { kind: "expense", name: "Pembelian Stok", icon: "package", colour: "cat-1", budget_group: "need", sort: sort++ });
  const gajiId = addCategory(db, ctx, { kind: "expense", name: "Gaji Karyawan", icon: "users", colour: "cat-4", budget_group: "need", sort: sort++ });
  const operasionalId = addCategory(db, ctx, { kind: "expense", name: "Operasional", icon: "wrench", colour: "cat-3", budget_group: "need", sort: sort++ });
  const pemasaranId = addCategory(db, ctx, { kind: "expense", name: "Pemasaran", icon: "megaphone", colour: "cat-9", budget_group: "want", sort: sort++ });
  const sewaId = addCategory(db, ctx, { kind: "expense", name: "Sewa Tempat", icon: "home", colour: "cat-5", budget_group: "need", sort: sort++ });

  // --- Tags ---
  const tagStok = addTag(db, ctx, "Stok", "cat-1");
  const tagOperasional = addTag(db, ctx, "Operasional", "cat-3");
  addTag(db, ctx, "Pajak", "cat-4");

  // --- Budgets ---
  const budgetSpecs = [
    [stokId, 9_500_000],
    [gajiId, 6_500_000],
    [operasionalId, 1_800_000],
    [pemasaranId, 1_000_000],
    [sewaId, 3_500_000],
  ];
  for (const mk of [prev, m]) {
    for (const [categoryId, amount] of budgetSpecs) addBudget(db, ctx, categoryId, mk, amount);
  }

  // --- Goals ---
  const goalCreated = startDate + "T12:00:00.000Z";
  addGoal(db, ctx, { name: "Dana Ekspansi", target_amount: 50_000_000, target_date: addMonths(today, 12), initial_amount: 10_000_000, icon: "trending-up", colour: "cat-2", sort: 0 }, goalCreated);
  addGoal(db, ctx, { name: "Cadangan Pajak", target_amount: 12_000_000, target_date: addMonths(today, 6), initial_amount: 3_000_000, icon: "landmark", colour: "cat-4", sort: 1 }, goalCreated);

  // --- Recurring ---
  addRecurring(db, ctx, { name: "Sewa Tempat", kind: "expense", amount: 3_500_000, account_id: bankId, category_id: sewaId, freq: "monthly", day_of_month: 1, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Internet Kantor", kind: "expense", amount: 400_000, account_id: bankId, category_id: cats.id("Tagihan & Utilitas/Internet"), freq: "monthly", day_of_month: 10, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Gaji Karyawan", kind: "expense", amount: 5_500_000, account_id: bankId, category_id: gajiId, freq: "monthly", day_of_month: 25, start_date: startDate, member_id: ownerId });
  addRecurring(db, ctx, { name: "Langganan Aplikasi", kind: "expense", amount: 250_000, account_id: walletId, category_id: operasionalId, freq: "monthly", day_of_month: 12, start_date: startDate, member_id: ownerId });

  // --- Monthly operating activity ---
  for (const [off, factor] of [[-2, 0.9], [-1, 0.95], [0, 1]]) {
    const mk = monthOf(addMonths(today, off));
    const amt = (/** @type {number} */ base) => round500(base * factor);
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 4, today), accountId: bankId, categoryId: penjualanId, amount: amt(9_000_000), note: "Penjualan mingguan", memberId: ownerId, tagIds: [tagStok] });
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 12, today), accountId: bankId, categoryId: penjualanId, amount: amt(7_500_000), note: "Penjualan mingguan", memberId: ownerId, tagIds: [tagStok] });
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 20, today), accountId: bankId, categoryId: penjualanId, amount: amt(6_000_000), note: "Penjualan mingguan", memberId: ownerId, tagIds: [tagStok] });
    addTx(db, ctx, { kind: "income", date: dateInMonth(mk, 8, today), accountId: bankId, categoryId: jasaId, amount: amt(2_500_000), note: "Jasa pemasangan", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 3, today), accountId: bankId, categoryId: stokId, amount: amt(5_000_000), note: "Pembelian stok", memberId: ownerId, tagIds: [tagStok] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 17, today), accountId: bankId, categoryId: stokId, amount: amt(3_500_000), note: "Pembelian stok", memberId: ownerId, tagIds: [tagStok] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 25, today), accountId: bankId, categoryId: gajiId, amount: amt(5_500_000), note: "Gaji karyawan", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 6, today), accountId: kasId, categoryId: operasionalId, amount: amt(650_000), note: "Operasional harian", memberId: ownerId, tagIds: [tagOperasional] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 14, today), accountId: walletId, categoryId: operasionalId, amount: amt(450_000), note: "Operasional harian", memberId: ownerId, tagIds: [tagOperasional] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 21, today), accountId: kasId, categoryId: operasionalId, amount: amt(300_000), note: "Operasional harian", memberId: ownerId, tagIds: [tagOperasional] });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 10, today), accountId: bankId, categoryId: pemasaranId, amount: amt(750_000), note: "Iklan & promosi", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 19, today), accountId: walletId, categoryId: pemasaranId, amount: amt(350_000), note: "Iklan & promosi", memberId: ownerId });
    addTx(db, ctx, { kind: "expense", date: dateInMonth(mk, 1, today), accountId: bankId, categoryId: sewaId, amount: amt(3_500_000), note: "Sewa tempat usaha", memberId: ownerId });
  }

  // --- Prive link: personal cash wallet <-> business owner capital/draw ---
  ensurePriveCategories(db, personal.id, personal.member_id, now);
  const personalCash = /** @type {any} */ (db.prepare(
    "SELECT * FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL AND currency = 'IDR' AND kind IN ('cash','bank','ewallet') ORDER BY sort, id LIMIT 1"
  ).get(personal.id));
  if (!personalCash) throw new Error("seed-demo: personal space has no IDR cash/bank/e-wallet account for Prive");
  const bizCapital = cats.system("owner_capital").id;
  const bizDraw = cats.system("owner_draw").id;
  const personalCats = categoryIndex(db, personal.id);
  const privCapital = personalCats.system("owner_capital").id;
  const privDraw = personalCats.system("owner_draw").id;
  ids.prive_personal_txs = [];
  const addPrive = (/** @type {"withdraw"|"deposit"} */ direction, /** @type {string} */ date, /** @type {number} */ amount, /** @type {string} */ note) => {
    const bizKind = direction === "withdraw" ? "income" : "expense";
    const privKind = direction === "withdraw" ? "expense" : "income";
    const bizCat = direction === "withdraw" ? bizCapital : bizDraw;
    const privCat = direction === "withdraw" ? privDraw : privCapital;
    addTx(db, ctx, { kind: bizKind, date, accountId: bankId, categoryId: bizCat, amount, note, memberId: ownerId, createdBy: ownerId });
    const personalCtx = { ledgerId: personal.id, memberId: personal.member_id, ids: { transactions: [] }, now };
    const privId = addTx(db, personalCtx, { kind: privKind, date, accountId: personalCash.id, categoryId: privCat, amount, note, memberId: personal.member_id, createdBy: personal.member_id });
    ids.prive_personal_txs.push({ ledger_id: personal.id, id: privId });
  };
  addPrive("withdraw", dateInMonth(prev2, 2, today), 3_000_000, "Setoran modal pemilik (demo)");
  addPrive("deposit", dateInMonth(prev, 5, today), 2_500_000, "Prive pemilik (demo)");
  addPrive("deposit", dateInMonth(m, 5, today), 1_500_000, "Prive pemilik (demo)");
  updateLedger(db, ledgerId, { prive_account_id: personalCash.id }, ownerId, now);

  // --- Manager-created transactions (approval workflow) ---
  const mgr = (/** @type {Record<string, any>} */ vals) => addTx(db, ctx, { memberId: bimaId, createdBy: bimaId, ...vals });
  mgr({ kind: "expense", date: addDays(today, -2), accountId: kasId, categoryId: operasionalId, amount: 450_000, note: "Perlengkapan kantor", tagIds: [tagOperasional] });
  mgr({ kind: "expense", date: addDays(today, -1), accountId: bankId, categoryId: stokId, amount: 4_500_000, note: "Pembelian stok tambahan", tagIds: [tagStok], approvalStatus: "pending" });
  mgr({ kind: "expense", date: today, accountId: kasId, categoryId: operasionalId, amount: 1_750_000, note: "Servis kendaraan operasional", tagIds: [tagOperasional], approvalStatus: "pending" });
  mgr({ kind: "expense", date: addDays(today, -3), accountId: walletId, categoryId: pemasaranId, amount: 1_200_000, note: "Iklan tambahan", approvalStatus: "rejected", approvedBy: ownerId, approvedAt: now, rejectionReason: "Belum sesuai anggaran bulan ini" });

  // --- Fixed assets ---
  addAsset(db, ctx, {
    name: "Kendaraan Operasional", category: "kendaraan", icon: "truck", colour: "cat-5", purchase_value: 32_000_000,
    purchase_date: addMonths(today, -18), depreciation_method: "declining", useful_life_months: null, depreciation_rate: 10,
    ownership_share: 100, note: "Kendaraan operasional (demo)",
  });
  addAsset(db, ctx, {
    name: "Peralatan Usaha", category: "peralatan", icon: "wrench", colour: "cat-3", purchase_value: 12_000_000,
    purchase_date: addMonths(today, -8), depreciation_method: "straight_line", useful_life_months: 48, depreciation_rate: 0,
    ownership_share: 100, note: "Peralatan usaha (demo)",
  });

  // --- Schedule, journal, info, simulations ---
  addSchedule(db, ctx, { title: "Stok Opname", date: addDays(today, 2), start_time: "09:00", end_time: "11:00", member_id: ownerId, estimated_amount: 0, note: "Hitung stok gudang" });
  addSchedule(db, ctx, { title: "Bayar Vendor", date: addDays(today, 4), start_time: "13:00", end_time: "14:00", member_id: bimaId, estimated_amount: 4_000_000, note: "Pembayaran vendor" });
  addSchedule(db, ctx, { title: "Rapat Bulanan", date: addDays(today, 7), start_time: "10:00", end_time: "11:00", member_id: ownerId, estimated_amount: 0, note: "Evaluasi penjualan bulanan" });

  addJournal(db, ctx, { title: "Catatan Rapat Bulanan", body: "Fokus bulan ini: efisiensi stok, target penjualan, dan kontrol biaya pemasaran.", visibility: "shared", author_member_id: ownerId }, daysAgoIso(now, 5));
  addJournal(db, ctx, { title: "Laporan Stok Mingguan", body: "Stok barang cepat habis perlu segera ditambah sebelum akhir pekan.", visibility: "shared", author_member_id: bimaId }, daysAgoIso(now, 2));
  addJournal(db, ctx, { title: "Catatan Pribadi Pemilik", body: "Rencana ekspansi tahun depan dan target cadangan pajak.", visibility: "private", author_member_id: ownerId }, daysAgoIso(now, 1));

  addInfo(db, ctx, { title: "Rekening Vendor", category: "rekening", content: "Bank Demo 000-0000-0000 a.n. Vendor Demo", contact: "Vendor Demo", visibility: "shared", owner_member_id: ownerId }, daysAgoIso(now, 3));
  addInfo(db, ctx, { title: "Kunci Brankas", category: "catatan", content: "Kombinasi contoh 0000 (data demo, bukan kunci asli).", contact: "", visibility: "private", owner_member_id: ownerId }, daysAgoIso(now, 1));

  addSimulation(db, ctx, {
    title: "Beli Mesin vs Sewa", months: 36,
    option_a_label: "Beli mesin produksi", option_a_upfront: 45_000_000, option_a_monthly: 500_000,
    option_b_label: "Sewa mesin", option_b_upfront: 2_000_000, option_b_monthly: 2_000_000,
  }, daysAgoIso(now, 4));
  addSimulation(db, ctx, {
    title: "Kantor Sendiri vs Sewa", months: 60,
    option_a_label: "Beli ruko", option_a_upfront: 350_000_000, option_a_monthly: 1_500_000,
    option_b_label: "Sewa ruko", option_b_upfront: 10_000_000, option_b_monthly: 6_000_000,
  }, daysAgoIso(now, 1));

  // --- Settings (no org PIN: leave unset so the demo owner is not locked out) ---
  writeSetting(db, ledgerId, "cycle_start_day", 1, ownerId, now);
}


// ---------------------------------------------------------------------------
// Reset / cleanup helpers
// ---------------------------------------------------------------------------

/** @param {any} db @param {string} ledgerId @param {any} ids @param {string} actorMemberId @param {string} now */
function clearDemoRows(db, ledgerId, ids, actorMemberId, now) {
  if (!ids || typeof ids !== "object") return;
  const syncEntities = ["transactions", "budgets", "accounts", "categories", "tags", "goals", "loans", "recurring", "card_statements"];
  for (const entity of syncEntities) {
    for (const id of Array.isArray(ids[entity]) ? ids[entity] : []) {
      const raw = getRaw(db, entity, ledgerId, id);
      if (raw && !raw.deleted_at) tombstoneRow(db, entity, ledgerId, id, actorMemberId, now);
    }
  }
  const plainEntities = ["assets", "investments", "investment_trades", "dca_plans", "schedule_events", "journal_entries", "info_items", "simulations"];
  for (const entity of plainEntities) {
    for (const id of Array.isArray(ids[entity]) ? ids[entity] : []) {
      db.prepare("DELETE FROM " + entity + " WHERE id = ? AND ledger_id = ?").run(id, ledgerId);
    }
  }
}

/** Remove personal-side Prive mirror transactions recorded in a business ledger's demo_ids. */
function clearPrivePersonalTxs(db, userId, oldIds, now) {
  const list = Array.isArray(oldIds?.prive_personal_txs) ? oldIds.prive_personal_txs : [];
  for (const item of list) {
    if (!item || typeof item.ledger_id !== "string" || typeof item.id !== "string") continue;
    const m = /** @type {any} */ (db.prepare("SELECT id FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(item.ledger_id, userId));
    if (!m) continue;
    const raw = getRaw(db, "transactions", item.ledger_id, item.id);
    if (raw && !raw.deleted_at) tombstoneRow(db, "transactions", item.ledger_id, item.id, m.id, now);
  }
}

function count(db, sql, ...args) {
  return Number(/** @type {any} */ (db.prepare(sql).get(...args)).n || 0);
}

/** A ledger is "empty" when it holds nothing beyond the defaults created with the space. */
function isPersonalEmpty(db, ledgerId) {
  const prive = "SELECT id FROM categories WHERE ledger_id = ? AND system_key IN ('owner_capital','owner_draw')";
  if (count(db, "SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND (category_id IS NULL OR category_id NOT IN (" + prive + "))", ledgerId, ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM goals WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM loans WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM recurring WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM tags WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM investments WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM dca_plans WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM schedule_events WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM journal_entries WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM info_items WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM simulations WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 0) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL", ledgerId) > 1) return false;
  if (count(db, "SELECT COUNT(*) AS n FROM categories WHERE ledger_id = ? AND deleted_at IS NULL AND (system_key IS NULL OR system_key NOT IN ('owner_capital','owner_draw'))", ledgerId) > DEFAULT_CATEGORY_COUNT) return false;
  return true;
}

function spaceCounts(db, ledgerId) {
  const c = (/** @type {string} */ sql) => count(db, sql, ledgerId);
  return {
    members: c("SELECT COUNT(*) AS n FROM members WHERE ledger_id = ? AND deleted_at IS NULL"),
    accounts: c("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL"),
    categories: c("SELECT COUNT(*) AS n FROM categories WHERE ledger_id = ? AND deleted_at IS NULL"),
    tags: c("SELECT COUNT(*) AS n FROM tags WHERE ledger_id = ? AND deleted_at IS NULL"),
    transactions: c("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'approved'"),
    pending_transactions: c("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'pending'"),
    rejected_transactions: c("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'rejected'"),
    budgets: c("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL"),
    goals: c("SELECT COUNT(*) AS n FROM goals WHERE ledger_id = ? AND deleted_at IS NULL"),
    recurring: c("SELECT COUNT(*) AS n FROM recurring WHERE ledger_id = ? AND deleted_at IS NULL"),
    loans: c("SELECT COUNT(*) AS n FROM loans WHERE ledger_id = ? AND deleted_at IS NULL"),
    card_statements: c("SELECT COUNT(*) AS n FROM card_statements WHERE ledger_id = ? AND deleted_at IS NULL"),
    assets: c("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ? AND deleted_at IS NULL"),
    investments: c("SELECT COUNT(*) AS n FROM investments WHERE ledger_id = ? AND deleted_at IS NULL"),
    investment_trades: c("SELECT COUNT(*) AS n FROM investment_trades WHERE ledger_id = ? AND deleted_at IS NULL"),
    dca_plans: c("SELECT COUNT(*) AS n FROM dca_plans WHERE ledger_id = ? AND deleted_at IS NULL"),
    schedule_events: c("SELECT COUNT(*) AS n FROM schedule_events WHERE ledger_id = ? AND deleted_at IS NULL"),
    journal_entries: c("SELECT COUNT(*) AS n FROM journal_entries WHERE ledger_id = ? AND deleted_at IS NULL"),
    info_items: c("SELECT COUNT(*) AS n FROM info_items WHERE ledger_id = ? AND deleted_at IS NULL"),
    simulations: c("SELECT COUNT(*) AS n FROM simulations WHERE ledger_id = ? AND deleted_at IS NULL"),
  };
}

function tagNames(db, ledgerId) {
  return /** @type {any[]} */ (db.prepare("SELECT name FROM tags WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE").all(ledgerId)).map((r) => String(r.name));
}

function findDemoSpaces(db, userId, internalMode, name) {
  return /** @type {any[]} */ (db.prepare(
    "SELECT l.id, l.name, l.mode, m.id AS member_id, m.role AS member_role " +
    "FROM ledgers l JOIN members m ON m.ledger_id = l.id AND m.user_id = ? AND m.deleted_at IS NULL " +
    "WHERE l.deleted_at IS NULL AND l.mode = ? AND l.name = ? ORDER BY l.created_at, l.id"
  ).all(userId, internalMode, name));
}

// ---------------------------------------------------------------------------
// Space seeders (marker / reset semantics)
// ---------------------------------------------------------------------------

function seedPersonal(db, { user, personal, reset, tz, now }) {
  const ledgerId = personal.id;
  const memberId = personal.member_id;
  const today = todayFor(db, ledgerId, tz);
  const marker = readSetting(db, ledgerId, DEMO_MARKER_KEY);
  const base = { key: "personal", id: ledgerId, name: personal.name, mode: "personal" };
  if (!reset && marker === "1") {
    return { ...base, action: "skipped", reason: "already seeded (use --reset to replace demo data)", counts: spaceCounts(db, ledgerId), tags: tagNames(db, ledgerId) };
  }
  const empty = isPersonalEmpty(db, ledgerId);
  if (!empty && marker !== "1") {
    if (reset) throw new Error("personal space \"" + personal.name + "\" contains data that was not created by seed-demo; refusing to reset it. Use a fresh account or remove the data manually.");
    return { ...base, action: "skipped", reason: "personal space already has non-demo data", counts: spaceCounts(db, ledgerId), tags: tagNames(db, ledgerId) };
  }
  let cleared = false;
  if (reset && marker === "1") {
    clearDemoRows(db, ledgerId, readSetting(db, ledgerId, DEMO_IDS_KEY), memberId, now);
    cleared = true;
  }
  const ids = emptyIds();
  seedPersonalData(db, { ledgerId, memberId, ids, user, today, now });
  writeSetting(db, ledgerId, DEMO_MARKER_KEY, "1", memberId, now);
  writeSetting(db, ledgerId, DEMO_IDS_KEY, ids, memberId, now);
  return { ...base, action: cleared ? "reset" : "seeded", counts: spaceCounts(db, ledgerId), tags: tagNames(db, ledgerId) };
}

function seedManaged(db, { user, key, mode, reset, tz, now, build, extra }) {
  const name = DEMO_SPACE_NAMES[key];
  const internal = MODE_INTERNAL[mode];
  const matches = findDemoSpaces(db, user.id, internal, name);
  const existing = matches[0] || null;
  const base = { key, mode, name };
  if (!reset) {
    if (existing && readSetting(db, existing.id, DEMO_MARKER_KEY) === "1") {
      return { ...base, id: existing.id, name: existing.name, action: "skipped", reason: "already seeded (use --reset to replace demo data)", counts: spaceCounts(db, existing.id), tags: tagNames(db, existing.id) };
    }
    let ledgerId, memberId;
    if (existing) {
      ledgerId = existing.id;
      memberId = existing.member_id;
    } else {
      const created = createSpace(db, { userId: user.id, memberName: user.display_name || "Anggota", mode, name, tz });
      ledgerId = created.ledgerId;
      memberId = created.memberId;
    }
    const ids = emptyIds();
    build(db, { ledgerId, memberId, ids, user, today: todayFor(db, ledgerId, tz), now, ...(extra || {}) });
    writeSetting(db, ledgerId, DEMO_MARKER_KEY, "1", memberId, now);
    writeSetting(db, ledgerId, DEMO_IDS_KEY, ids, memberId, now);
    const ledger = /** @type {any} */ (db.prepare("SELECT name FROM ledgers WHERE id = ?").get(ledgerId));
    return { ...base, id: ledgerId, name: ledger ? ledger.name : name, action: "seeded", counts: spaceCounts(db, ledgerId), tags: tagNames(db, ledgerId) };
  }
  // Reset: validate every matching demo space first, then purge and recreate.
  for (const m of matches) {
    const marker = readSetting(db, m.id, DEMO_MARKER_KEY);
    if (marker !== "1" && !isPersonalEmpty(db, m.id)) {
      throw new Error("space \"" + m.name + "\" (" + m.id + ") contains data that was not created by seed-demo; refusing to reset it.");
    }
  }
  let cleared = false;
  for (const m of matches) {
    clearPrivePersonalTxs(db, user.id, readSetting(db, m.id, DEMO_IDS_KEY), now);
    purgeLedger(db, m.id, now);
    cleared = true;
  }
  const created = createSpace(db, { userId: user.id, memberName: user.display_name || "Anggota", mode, name, tz });
  const ids = emptyIds();
  build(db, { ledgerId: created.ledgerId, memberId: created.memberId, ids, user, today: todayFor(db, created.ledgerId, tz), now, ...(extra || {}) });
  writeSetting(db, created.ledgerId, DEMO_MARKER_KEY, "1", created.memberId, now);
  writeSetting(db, created.ledgerId, DEMO_IDS_KEY, ids, created.memberId, now);
  return { ...base, id: created.ledgerId, name, action: cleared ? "reset" : "seeded", counts: spaceCounts(db, created.ledgerId), tags: tagNames(db, created.ledgerId) };
}

// ---------------------------------------------------------------------------
// Gamification (per user, across spaces)
// ---------------------------------------------------------------------------

function seedGamification(db, user, tz, now) {
  const today = todayIn(tz);
  let added = 0;
  for (let i = 0; i < ACTIVITY_DAYS; i++) {
    const d = addDays(today, -i);
    const r = db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, ?)").run(user.id, d);
    if (Number(r.changes) > 0) added++;
  }
  const dates = /** @type {any[]} */ (db.prepare("SELECT date FROM activity_days WHERE user_id = ? ORDER BY date ASC").all(user.id)).map((r) => String(r.date));
  const { longest } = computeStreaks(dates, today);
  const memberLedgers = /** @type {any[]} */ (db.prepare(
    "SELECT m.ledger_id FROM members m JOIN ledgers l ON l.id = m.ledger_id WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL"
  ).all(user.id)).map((r) => String(r.ledger_id));
  const ph = memberLedgers.map(() => "?").join(",");
  const countIn = (/** @type {string} */ table, /** @type {string} */ where, /** @type {any[]} */ params) => {
    if (!memberLedgers.length) return 0;
    return Number(/** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM " + table + " WHERE deleted_at IS NULL AND ledger_id IN (" + ph + ") AND " + where).get(...memberLedgers, ...params)).n || 0);
  };
  const txCount = memberLedgers.length
    ? Number(/** @type {any} */ (db.prepare(
      "SELECT COUNT(*) AS n FROM transactions t WHERE t.deleted_at IS NULL AND t.ledger_id IN (" + ph + ") " +
      "AND EXISTS (SELECT 1 FROM members m WHERE m.id = t.created_by AND m.ledger_id = t.ledger_id AND m.user_id = ? AND m.deleted_at IS NULL)"
    ).get(...memberLedgers, user.id)).n || 0)
    : 0;
  const budgetCount = countIn("budgets", "1 = 1", []);
  const goalDone = countIn("goals", "achieved_at IS NOT NULL", []);
  const invCount = Number(/** @type {any} */ (db.prepare(
    "SELECT COUNT(*) AS n FROM investments i WHERE i.deleted_at IS NULL " +
    "AND EXISTS (SELECT 1 FROM members m JOIN ledgers l ON l.id = m.ledger_id WHERE m.id = i.created_by AND m.ledger_id = i.ledger_id AND m.user_id = ? AND l.deleted_at IS NULL)"
  ).get(user.id)).n || 0);
  const couple = !!db.prepare(
    "SELECT 1 AS x FROM members m JOIN ledgers l ON l.id = m.ledger_id " +
    "WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL AND l.mode = 'household' " +
    "AND (SELECT COUNT(*) FROM members m2 WHERE m2.ledger_id = l.id AND m2.deleted_at IS NULL) >= 2 LIMIT 1"
  ).get(user.id);
  const business = !!db.prepare(
    "SELECT 1 AS x FROM members m JOIN ledgers l ON l.id = m.ledger_id " +
    "WHERE m.user_id = ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL AND l.mode = 'organisation' AND m.role IN ('owner','admin') LIMIT 1"
  ).get(user.id);
  const userRow = /** @type {any} */ (db.prepare("SELECT pin_hash FROM users WHERE id = ?").get(user.id));
  const earned = {
    first_tx: txCount >= 1,
    tx_100: txCount >= 100,
    first_budget: budgetCount >= 1,
    goal_reached: goalDone >= 1,
    first_investment: invCount >= 1,
    streak_7: longest >= 7,
    streak_30: longest >= 30,
    couple_space: couple,
    business_space: business,
    pin_set: !!userRow?.pin_hash,
  };
  const earnedKeys = [];
  for (const def of BADGES) {
    if (!earned[def.key]) continue;
    earnedKeys.push(def.key);
    db.prepare("INSERT INTO badges (user_id, badge_key, earned_at) VALUES (?, ?, ?) ON CONFLICT(user_id, badge_key) DO NOTHING").run(user.id, def.key, now);
  }
  return { activity_days: ACTIVITY_DAYS, activity_days_added: added, badges: earnedKeys };
}

// ---------------------------------------------------------------------------
// Public entry point + CLI formatting
// ---------------------------------------------------------------------------

/**
 * Seed demo data for an existing user.
 * @param {any} db
 * @param {{user: any, mode?: string, reset?: boolean, tz?: string, now?: Date}} opts
 */
export function seedDemo(db, opts) {
  const { user, mode = "all", reset = false, tz = "Asia/Makassar", now: nowDate = new Date() } = opts || {};
  if (!DEMO_MODES.includes(mode)) throw new Error("invalid mode: " + mode + " (expected all, personal, couple, or business)");
  if (!user || !user.id) throw new Error("user not found");
  const now = nowDate.toISOString();
  return withTx(db, () => {
    const summary = {
      ok: true,
      user: { id: user.id, email: user.email || null, username: user.username || null, display_name: user.display_name || null },
      mode, reset,
      spaces: /** @type {any[]} */ ([]),
      gamification: /** @type {any} */ ({}),
    };
    // Always ensure the personal space exists (also the Prive wallet target for a Business demo).
    const personal = ensurePersonalSpace(db, user.id);
    if (mode === "all" || mode === "personal") {
      summary.spaces.push(seedPersonal(db, { user, personal, reset, tz, now }));
    }
    if (mode === "all" || mode === "couple") {
      summary.spaces.push(seedManaged(db, { user, key: "couple", mode: "couple", reset, tz, now, build: seedCoupleData }));
    }
    if (mode === "all" || mode === "business") {
      summary.spaces.push(seedManaged(db, { user, key: "business", mode: "business", reset, tz, now, build: seedBusinessData, extra: { personal } }));
    }
    summary.gamification = seedGamification(db, user, tz, now);
    return summary;
  });
}

/** Human-readable CLI summary lines (also followed by the structured seed_demo log line). */
export function formatSummary(summary) {
  const lines = [];
  const who = summary.user.email || summary.user.username || summary.user.id;
  lines.push("seed-demo: " + who + " (mode=" + summary.mode + (summary.reset ? ", reset" : "") + ")");
  for (const s of summary.spaces) {
    const label = "- " + s.name + " [" + s.mode + "] id=" + s.id;
    if (s.action === "skipped") {
      lines.push(label + " -> skipped: " + s.reason);
      continue;
    }
    lines.push(label + " -> " + s.action);
    lines.push("  counts: " + Object.entries(s.counts || {}).map(([k, v]) => k + "=" + v).join(" "));
    lines.push("  tags: " + ((s.tags && s.tags.length) ? s.tags.join(", ") : "(none)"));
  }
  const g = summary.gamification || {};
  lines.push("gamification: activity_days=" + (g.activity_days || 0) + " (added " + (g.activity_days_added || 0) + ") badges=" + ((g.badges || []).join(",") || "(none)"));
  lines.push("marker: L:demo_seeded=1 on seeded spaces; re-run without --reset skips them; --reset replaces demo data only.");
  return lines;
}

