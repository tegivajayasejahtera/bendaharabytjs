// @ts-check
import { COLUMNS } from "../db/entities.js";
import { validateRow } from "../domain/validate.js";
import { toBase } from "../domain/money.js";
import { getRaw } from "../db/store.js";

/**
 * @typedef {{ok: false, code: string, error: string, field?: string}} Rejection
 * @typedef {object} Sx
 * @property {import("node:sqlite").DatabaseSync} db
 * @property {string} ledgerId
 * @property {string} [userId] caller user id (email minimization for member rows)
 * @property {{id: string, role: string}} member
 * @property {string} today          household-local date (YYYY-MM-DD)
 */

const rej = (/** @type {string} */ code, /** @type {string} */ error, /** @type {string} */ field = undefined) => /** @type {Rejection} */ ({ ok: false, code, error, field });

const LABELS = {
  name: "Nama", kind: "Jenis", date: "Tanggal", amount: "Nominal", currency: "Mata uang", account_id: "Akun",
  opening_date: "Tanggal", month: "Bulan", key: "Kunci", value: "Nilai", display_name: "Nama", counterparty: "Pihak",
  tx_id: "Transaksi", freq: "Frekuensi", start_date: "Tanggal mulai", due_day: "Tanggal jatuh tempo", period_end: "Tanggal cetak",
  due_date: "Jatuh tempo", direction: "Arah", principal: "Pokok", target_amount: "Target", category_id: "Kategori",
  limit_group: "Grup limit", summary: "Ringkasan", action: "Aksi", count: "Jumlah", detail: "Rincian",
};
const label = (/** @type {string} */ f) => /** @type {Record<string,string>} */ (LABELS)[f] || f;

/**
 * Coerce and type-check client data into column values (full replacement: omitted → default / NULL).
 * Unknown keys (including version, created_at, _pending, …) are ignored.
 * @param {string} entity
 * @param {Record<string, any>} data
 * @returns {{ok: true, vals: Record<string, any>} | Rejection}
 */
export function normalize(entity, data) {
  const specs = COLUMNS[entity];
  /** @type {Record<string, any>} */
  const vals = {};
  for (const [col, spec] of Object.entries(specs)) {
    const [type, required, def] = spec;
    let v = data[col];
    if (v === undefined || (v === null && type !== "j")) {
      if (def !== undefined) v = typeof def === "object" && def !== null ? JSON.parse(JSON.stringify(def)) : def;
      else if (required) return rej("validation", label(col) + " harus diisi.", col);
      else v = null;
    }
    if (v === null) { vals[col] = null; continue; }
    switch (type) {
      case "s":
        if (typeof v !== "string") return rej("validation", label(col) + " harus berupa teks.", col);
        if (v.length > 500) return rej("too_long", label(col) + " terlalu panjang.", col);
        if (col === "name" || col === "counterparty" || col === "display_name" || col === "limit_group") v = v.trim();
        break;
      case "i":
        if (typeof v !== "number" || !Number.isInteger(v) || !Number.isSafeInteger(v)) return rej("validation", label(col) + " harus bilangan bulat.", col);
        break;
      case "r":
        if (typeof v !== "number" || !Number.isFinite(v)) return rej("validation", label(col) + " harus angka.", col);
        break;
      case "b":
        if (v === true || v === 1) v = 1;
        else if (v === false || v === 0) v = 0;
        else return rej("validation", label(col) + " tidak valid.", col);
        break;
      case "j":
        if (JSON.stringify(v).length > 20000) return rej("too_long", label(col) + " terlalu besar.", col);
        break;
    }
    vals[col] = v;
  }
  return { ok: true, vals };
}

/** Known settings keys and their value checks (SPEC §4.6). */
const LEDGER_SETTINGS = {
  base_currency: (/** @type {any} */ v) => v === "IDR",
  timezone: (/** @type {any} */ v) => {
    if (typeof v !== "string") return false;
    try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; }
  },
  week_start: (/** @type {any} */ v) => Number.isInteger(v) && v >= 1 && v <= 7,
  budget_alert_pct: (/** @type {any} */ v) => Number.isInteger(v) && v >= 1 && v <= 100,
  currencies: (/** @type {any} */ v) => Array.isArray(v) && v.length <= 50 && v.every((c) => typeof c === "string" && /^[A-Z]{3}$/.test(c)),
  last_budget_celebrated: (/** @type {any} */ v) => v === null || (typeof v === "string" && /^\d{4}-\d{2}$/.test(v)),
  // Member who completed the household wizard; drives the one-time welcome card (SPEC amendment A2).
  setup_by: (/** @type {any} */ v) => v === null || (typeof v === "string" && v.length >= 1 && v.length <= 64),
  // v3: payday cycle, 50/30/20 method, toggles, emergency fund, target allocation.
  cycle_start_day: (/** @type {any} */ v) => Number.isInteger(v) && v >= 1 && v <= 28,
  budget_method: (/** @type {any} */ v) => v === "custom" || v === "balanced",
  budget_groups_enabled: (/** @type {any} */ v) => typeof v === "boolean",
  emergency_months: (/** @type {any} */ v) => v === 3 || v === 6 || v === 9 || v === 12,
  investment_targets: (/** @type {any} */ v) => {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
    return Object.entries(v).every(([k, x]) => ["stock", "mutual_fund", "etf", "bond", "crypto", "gold", "silver"].includes(k) && typeof x === "number" && x >= 0 && x <= 100);
  },
  show_remaining: (/** @type {any} */ v) => typeof v === "boolean",
  warn_before_over: (/** @type {any} */ v) => typeof v === "boolean",
  language: (/** @type {any} */ v) => v === "id" || v === "en",
  // v3 auto-budget state: { version: 1, months: { "YYYY-MM": { amounts: { categoryId: number } } } }.
  // Bounded shape so a client cannot store arbitrary or oversized blobs.
  auto_budget: (/** @type {any} */ v) => {
    if (v === null) return true;
    if (typeof v !== "object" || Array.isArray(v)) return false;
    if (v.version !== 1) return false;
    if (!v.months || typeof v.months !== "object" || Array.isArray(v.months)) return false;
    const months = Object.entries(v.months);
    if (months.length > 60) return false;
    return months.every(([k, m]) => {
      if (!/^\d{4}-\d{2}$/.test(k)) return false;
      if (!m || typeof m !== "object" || Array.isArray(m)) return false;
      const mm = /** @type {any} */ (m);
      if (!mm.amounts || typeof mm.amounts !== "object" || Array.isArray(mm.amounts)) return false;
      const amounts = Object.entries(mm.amounts);
      if (amounts.length > 500) return false;
      return amounts.every(([catId, amount]) => typeof catId === "string" && catId.length > 0 && catId.length <= 80 && typeof amount === "number" && Number.isFinite(amount) && amount >= 0);
    });
  },
};
const MEMBER_SETTINGS = {
  last_account_id: (/** @type {any} */ v) => v === null || typeof v === "string",
  // Per-member: the welcome card was dismissed (SPEC amendment A2).
  welcome_done: (/** @type {any} */ v) => typeof v === "boolean",
  // Per-member: the second member finished the household onboarding review (amendment A6).
  onboarding_done: (/** @type {any} */ v) => typeof v === "boolean",
  // Rows created by the dev-tools demo seeder, so "Hapus data demo" only removes those (Amendment A5).
  devtools_demo_ids: (/** @type {any} */ v) => {
    if (v === null) return true;
    if (typeof v !== "object" || Array.isArray(v)) return false;
    const keys = Object.keys(v);
    if (keys.length > 20) return false;
    return keys.every((k) => Array.isArray(v[k]) && v[k].length <= 2000 && v[k].every((id) => typeof id === "string"));
  },
  quick_categories: (/** @type {any} */ v) => v === null || (Array.isArray(v) && v.length <= 20 && v.every((c) => typeof c === "string")),
  // Per-member profile photo (feedback 5, 2026-12-12): compressed data URL, capped so the synced
  // setting stays small (a 128 px JPEG is ~8-15 kB; the cap leaves headroom and bounds a bad client).
  avatar: (/** @type {any} */ v) => v === null || (typeof v === "string" && v.length <= 60000 && /^data:image\/(jpeg|png|webp);base64,/.test(v)),
};

/**
 * @param {Sx} sx
 * @param {string} table
 * @param {string | null | undefined} id
 * @returns {Record<string, any> | undefined}
 */
function rowOf(sx, table, id) {
  if (!id) return undefined;
  return getRaw(sx.db, table, sx.ledgerId, id);
}
const isLive = (/** @type {any} */ r) => !!r && !r.deleted_at;

/**
 * A reference is acceptable when it points to a live row of this ledger, or when the (unchanged)
 * field of the row being rewritten already held the same id (SPEC §4.1).
 */
function refOk(sx, table, id, existing, field) {
  if (id == null) return true;
  if (isLive(rowOf(sx, table, id))) return true;
  return !!existing && existing[field] === id && !!rowOf(sx, table, id);
}

/**
 * Semantic validation + server-derived fields for a normalised row (SPEC §4.4).
 * May modify `vals` (transactions: currency, rate, base_amount, to_amount, member_id).
 * @param {Sx} sx
 * @param {string} entity
 * @param {string} id
 * @param {Record<string, any>} vals
 * @param {Record<string, any> | undefined} existing raw current row
 * @returns {{ok: true} | Rejection}
 */
export function checkRow(sx, entity, id, vals, existing) {
  if (entity === "transactions") preTransaction(sx, vals);
  const row = { ...vals, id };
  const ctx = {
    ledgerId: sx.ledgerId,
    isLiveMember: (/** @type {string} */ mid) => isLive(rowOf(sx, "members", mid)),
    isLiveTag: (/** @type {string} */ tid) => isLive(rowOf(sx, "tags", tid)),
    level1: (/** @type {string} */ cid) => { const c = rowOf(sx, "categories", cid); return isLive(c) ? c : null; },
    categoryHasChildren: (/** @type {string} */ cid) =>
      !!sx.db.prepare("SELECT 1 FROM categories WHERE ledger_id = ? AND parent_id = ? AND deleted_at IS NULL LIMIT 1").get(sx.ledgerId, cid),
  };
  if (entity !== "members" && entity !== "ledgers" && entity !== "activities") {
    const v = validateRow(entity, row, ctx);
    if (!v.ok) return rej(v.code, v.error, v.field);
  } else if (!vals.display_name && entity === "members") {
    return rej("validation", "Nama harus diisi.", "display_name");
  } else if (entity === "ledgers" && !vals.name) {
    return rej("validation", "Nama harus diisi.", "name");
  }
  switch (entity) {
    case "accounts": return checkAccount(sx, id, vals, existing);
    case "categories": return checkCategory(sx, vals, existing);
    case "transactions": return checkTransaction(sx, vals, existing);
    case "budgets": return checkBudget(sx, vals, existing);
    case "recurring": return checkRecurring(sx, vals, existing);
    case "goals": return checkGoal(sx, vals, existing);
    case "loans": return checkLoan(sx, vals, existing);
    case "card_statements": return checkCardStatement(sx, id, vals);
    case "settings": return checkSetting(sx, id, vals, existing);
    case "activities": return checkActivity(vals);
    default: return { ok: true };
  }
}

/** Derive currency and same-currency to_amount before the generic validator runs. */
function preTransaction(sx, vals) {
  const acc = rowOf(sx, "accounts", vals.account_id);
  if (acc && vals.currency == null) vals.currency = acc.currency;
  if (vals.kind === "transfer" && acc) {
    const to = rowOf(sx, "accounts", vals.to_account_id);
    if (to && to.currency === acc.currency) vals.to_amount = vals.amount;
  }
}

function checkAccount(sx, id, vals, existing) {
  if (vals.owner_member_id && !refOk(sx, "members", vals.owner_member_id, existing, "owner_member_id")) return rej("validation", "Pemilik dompet tidak valid.", "owner_member_id");
  if (vals.kind === "credit_card" && !(vals.credit_limit > 0)) return rej("validation", "Limit kartu kredit harus diisi.", "credit_limit");
  if (existing && (existing.kind !== vals.kind || existing.currency !== vals.currency)) {
    const used = sx.db.prepare("SELECT 1 FROM transactions WHERE ledger_id = ? AND (account_id = ? OR to_account_id = ?) LIMIT 1").get(sx.ledgerId, id, id);
    if (used && existing.kind !== vals.kind) return rej("kind_locked", "Jenis dompet tidak bisa diubah setelah dompet dipakai untuk transaksi.", "kind");
    if (used && existing.currency !== vals.currency) return rej("currency_locked", "Mata uang dompet tidak bisa diubah setelah dompet dipakai untuk transaksi.", "currency");
  }
  return { ok: true };
}

function checkCategory(sx, vals, existing) {
  if (existing && existing.system_key) {
    if (vals.system_key !== existing.system_key) return rej("system_category", "Kategori bawaan tidak bisa diubah jenisnya.", "system_key");
    if (vals.archived) return rej("system_category", "Kategori bawaan tidak bisa diarsipkan.", "archived");
    if (vals.parent_id) return rej("system_category", "Kategori bawaan harus kategori utama.", "parent_id");
  }
  return { ok: true };
}

function checkTransaction(sx, vals, existing) {
  const acc = rowOf(sx, "accounts", vals.account_id);
  if (!acc || (!isLive(acc) && !(existing && existing.account_id === vals.account_id))) return rej("validation", "Dompet tidak ditemukan.", "account_id");
  if (vals.currency == null) vals.currency = acc.currency;
  if (vals.currency !== acc.currency) return rej("validation", "Gunakan mata uang yang sama dengan mata uang dompet.", "currency");
  if (vals.kind === "transfer") {
    const to = rowOf(sx, "accounts", vals.to_account_id);
    if (!to || (!isLive(to) && !(existing && existing.to_account_id === vals.to_account_id))) return rej("validation", "Dompet tujuan tidak ditemukan.", "to_account_id");
    if (to.currency === acc.currency) vals.to_amount = vals.amount;
  } else {
    vals.to_amount = null;
  }
  if (vals.kind === "expense" || vals.kind === "income") {
    const cat = rowOf(sx, "categories", vals.category_id);
    if (!cat || (!isLive(cat) && !(existing && existing.category_id === vals.category_id))) return rej("validation", "Kategori tidak ditemukan.", "category_id");
    if (cat.kind !== vals.kind) return rej("validation", "Kategori tidak cocok dengan jenis transaksi.", "category_id");
  }
  if (vals.member_id == null) vals.member_id = sx.member.id;
  if (!refOk(sx, "members", vals.member_id, existing, "member_id")) return rej("validation", "Anggota tidak valid.", "member_id");
  if (vals.parent_id && !rowOf(sx, "transactions", vals.parent_id)) return rej("validation", "Transaksi induk tidak ditemukan.", "parent_id");
  if (!(vals.date >= "1970-01-01" && vals.date <= addDaysIso(sx.today, 366))) return rej("validation", "Tanggal di luar rentang.", "date");
  if (vals.currency === "IDR") vals.rate_to_base = 1;
  if (!(vals.rate_to_base > 0)) return rej("validation", "Kurs harus lebih dari 0.", "rate_to_base");
  // Server value wins for base_amount (client value is only a hint).
  vals.base_amount = toBase(vals.amount, vals.currency, vals.rate_to_base);
  if (vals.orig_amount != null && !vals.orig_currency) return rej("validation", "Mata uang asal harus diisi.", "orig_currency");
  if (vals.orig_amount == null && vals.orig_currency != null) return rej("validation", "Nominal asal harus diisi.", "orig_amount");
  if (vals.recurring_id == null !== (vals.occurrence_date == null)) return rej("validation", "Tagihan rutin dan tanggalnya harus diisi bersama.", "occurrence_date");
  if (vals.loan_id == null !== (vals.instalment_no == null)) return rej("validation", "Pinjaman dan nomor cicilan harus diisi bersama.", "instalment_no");
  return { ok: true };
}

function addDaysIso(d, n) {
  const [y, m, dd] = d.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, dd + n));
  return dt.toISOString().slice(0, 10);
}

function checkBudget(sx, vals, existing) {
  const cat = rowOf(sx, "categories", vals.category_id);
  if (!cat || (!isLive(cat) && !(existing && existing.category_id === vals.category_id))) return rej("validation", "Kategori tidak ditemukan.", "category_id");
  if (cat.kind !== "expense") return rej("validation", "Anggaran hanya untuk kategori pengeluaran.", "category_id");
  // A level-2 subcategory may carry its own cap (feedback 10, 2026-12-12); it must sit under a
  // live level-1 expense category, and deeper nesting / unknown / deleted parents are still rejected.
  if (cat.parent_id) {
    const parent = rowOf(sx, "categories", cat.parent_id);
    if (!isLive(parent) || parent.parent_id || parent.kind !== "expense") return rej("validation", "Anggaran hanya untuk kategori pengeluaran utama atau subkategorinya.", "category_id");
  }
  if (vals.month === "*" && !vals.start_month) return rej("validation", "Pilih bulan mulai untuk anggaran rutin.", "start_month");
  if (vals.month !== "*" && vals.start_month != null) return rej("validation", "Bulan mulai hanya untuk templat.", "start_month");
  return { ok: true };
}

function checkRecurring(sx, vals, existing) {
  if (!refOk(sx, "accounts", vals.account_id, existing, "account_id")) return rej("validation", "Akun tidak ditemukan.", "account_id");
  if (vals.to_account_id && !refOk(sx, "accounts", vals.to_account_id, existing, "to_account_id")) return rej("validation", "Akun tujuan tidak ditemukan.", "to_account_id");
  if (vals.kind === "transfer" && vals.category_id != null) return rej("validation", "Transfer tidak boleh punya kategori.", "category_id");
  if (vals.kind !== "transfer" && vals.to_account_id != null) return rej("validation", "Hanya transfer yang punya akun tujuan.", "to_account_id");
  if (vals.category_id && !refOk(sx, "categories", vals.category_id, existing, "category_id")) return rej("validation", "Kategori tidak ditemukan.", "category_id");
  if (vals.member_id && !refOk(sx, "members", vals.member_id, existing, "member_id")) return rej("validation", "Anggota tidak valid.", "member_id");
  if (!Array.isArray(vals.skipped_dates) || vals.skipped_dates.some((/** @type {any} */ d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) return rej("validation", "Tanggal yang dilewati tidak valid.", "skipped_dates");
  if (vals.skipped_dates.length > 24) vals.skipped_dates = vals.skipped_dates.slice(-24);
  return { ok: true };
}

function checkGoal(sx, vals, existing) {
  if (vals.account_id) {
    const a = rowOf(sx, "accounts", vals.account_id);
    if (!a || (!isLive(a) && !(existing && existing.account_id === vals.account_id))) return rej("validation", "Akun tidak ditemukan.", "account_id");
    if (!["cash", "bank", "ewallet"].includes(a.kind)) return rej("validation", "Pilih dompet tunai, rekening bank, atau dompet digital sebagai tujuan.", "account_id");
  }
  return { ok: true };
}

function checkLoan(sx, vals, existing) {
  const a = rowOf(sx, "accounts", vals.account_id);
  if (!a || (!isLive(a) && !(existing && existing.account_id === vals.account_id))) return rej("validation", "Dompet pinjaman tidak ditemukan.", "account_id");
  const want = vals.direction === "payable" ? "loan_payable" : "loan_receivable";
  if (a.kind !== want) return rej("validation", "Jenis pinjaman tidak cocok dengan jenis dompet.", "direction");
  if (vals.pay_account_id && !refOk(sx, "accounts", vals.pay_account_id, existing, "pay_account_id")) return rej("validation", "Dompet pembayaran tidak ditemukan.", "pay_account_id");
  return { ok: true };
}

function checkCardStatement(sx, id, vals) {
  const a = rowOf(sx, "accounts", vals.account_id);
  if (!isLive(a)) return rej("validation", "Akun tidak ditemukan.", "account_id");
  if (a && a.kind !== "credit_card") return rej("validation", "Pilih dompet kartu kredit.", "account_id");
  if (id !== "cs:" + vals.account_id + ":" + vals.period_end) return rej("validation", "ID tagihan tidak valid.", "id");
  return { ok: true };
}

function checkSetting(sx, id, vals, existing) {
  if (vals.member_id == null) {
    const check = /** @type {Record<string, Function>} */ (LEDGER_SETTINGS)[vals.key];
    if (!check) return rej("validation", "Pengaturan tidak dikenal.", "key");
    if (id !== "L:" + vals.key) return rej("validation", "ID pengaturan tidak valid.", "id");
    if (!check(vals.value)) return rej("validation", "Nilai pengaturan tidak valid.", "value");
  } else {
    const check = /** @type {Record<string, Function>} */ (MEMBER_SETTINGS)[vals.key];
    if (!check) return rej("validation", "Pengaturan tidak dikenal.", "key");
    if (id !== "M:" + vals.member_id + ":" + vals.key) return rej("validation", "ID pengaturan tidak valid.", "id");
    if (!refOk(sx, "members", vals.member_id, existing, "member_id")) return rej("validation", "Anggota tidak valid.", "member_id");
    if (!check(vals.value)) return rej("validation", "Nilai pengaturan tidak valid.", "value");
  }
  return { ok: true };
}

/** Vocabulary of the synced audit trail (migration 004, amendment A6). */
const ACTIVITY_KINDS = new Set([
  "transactions", "accounts", "categories", "tags", "receipts", "budgets", "recurring", "goals", "loans",
  "card_statements", "settings", "members", "ledgers", "mixed", "conflict",
]);
const ACTIVITY_ACTIONS = new Set(["created", "updated", "deleted", "mixed"]);

/**
 * Audit rows are client-authored summaries, so only their shape and vocabulary are checked
 * (no references to other rows). Trims the summary so the stored and synced text match.
 * @param {Record<string, any>} vals
 */
function checkActivity(vals) {
  if (!ACTIVITY_KINDS.has(vals.kind)) return rej("validation", "Jenis aktivitas tidak valid.", "kind");
  if (!ACTIVITY_ACTIONS.has(vals.action)) return rej("validation", "Aksi aktivitas tidak valid.", "action");
  const summary = typeof vals.summary === "string" ? vals.summary.trim() : "";
  if (!summary) return rej("validation", "Ringkasan harus diisi.", "summary");
  if (summary.length > 200) return rej("too_long", "Ringkasan maksimal 200 karakter.", "summary");
  vals.summary = summary;
  if (!Number.isInteger(vals.count) || vals.count < 0) return rej("validation", "Jumlah harus bilangan bulat minimal 0.", "count");
  const detail = vals.detail;
  if (detail === null || typeof detail !== "object" || Array.isArray(detail)) return rej("validation", "Rincian harus berupa objek.", "detail");
  return { ok: true };
}
