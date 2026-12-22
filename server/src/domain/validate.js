// @ts-check
/**
 * Server-side row validation (SPEC §4.4). Pure ESM so the web app can reuse the
 * field-level checks; server-specific rules (existence checks against other rows)
 * are performed by the sync/push engine using ctx.
 *
 * @typedef {{ok: true}} OkResult
 * @typedef {{ok: false, code: string, error: string, field?: string}} ErrResult
 * @typedef {OkResult | ErrResult} ValidateResult
 */

const ERR = (code, error, field) => ({ ok: false, code, error, field });

function isStr(v) { return typeof v === "string"; }
function isInt(v) { return typeof v === "number" && Number.isInteger(v); }
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s)); }
function isMonth(s) { return s === "*" || /^\d{4}-\d{2}$/.test(String(s)); }

const NAME_MAX = 60, NOTE_MAX = 500, TAG_NAME_MAX = 30, PARTY_MAX = 80, LIMIT_GROUP_MAX = 60;

function checkLen(v, max, field, label) {
  if (isStr(v) && v.length > max) return ERR("too_long", label + " maksimal " + max + " karakter.", field);
  return null;
}

/**
 * Validate a row for the given entity against DDL + field rules.
 * ctx provides lookup helpers the server fills: {ledgerId, isLiveAccount, isLiveCategory,
 * isLiveMember, isLiveTag, categoryKind, accountCurrency, level1, categoryHasChildren}.
 * @param {string} entity
 * @param {object} row
 * @param {object} ctx
 * @returns {ValidateResult}
 */
export function validateRow(entity, row, ctx) {
  switch (entity) {
    case "accounts": return validateAccount(row, ctx);
    case "categories": return validateCategory(row, ctx);
    case "tags": return validateTag(row);
    case "transactions": return validateTx(row, ctx);
    case "budgets": return validateBudget(row, ctx);
    case "recurring": return validateRecurring(row);
    case "loans": return validateLoan(row, ctx);
    case "goals": return validateGoal(row, ctx);
    case "settings": return validateSetting(row);
    case "members": return validateMember(row);
    case "ledgers": return validateLedger(row);
    case "card_statements": return validateCardStatement(row);
    case "receipts": return validateReceipt(row);
    default: return ERR("validation", "Entitas tidak dikenal.", "entity");
  }
}

function validateAccount(row, ctx) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Isi nama.", "name");
  let e = checkLen(row.name, NAME_MAX, "name", "Nama"); if (e) return e;
  const kinds = ["cash", "bank", "ewallet", "credit_card", "loan_payable", "loan_receivable"];
  if (!kinds.includes(row.kind)) return ERR("validation", "Jenis dompet tidak valid.", "kind");
  if (!isStr(row.currency) || row.currency.length !== 3) return ERR("validation", "Mata uang tidak valid.", "currency");
  if (!isInt(row.opening_balance)) return ERR("validation", "Saldo awal harus berupa angka.", "opening_balance");
  if (!isDate(row.opening_date)) return ERR("validation", "Tanggal tidak valid.", "opening_date");
  if (row.kind === "credit_card") {
    if (!(row.credit_limit > 0)) return ERR("validation", "Isi batas kredit.", "credit_limit");
    if (!(row.statement_day >= 1 && row.statement_day <= 31)) return ERR("validation", "Tanggal cetak tagihan tidak valid.", "statement_day");
    if (!(row.due_day >= 1 && row.due_day <= 31)) return ERR("validation", "Tanggal jatuh tempo tidak valid.", "due_day");
  }
  if (row.limit_group != null) {
    if (!isStr(row.limit_group)) return ERR("validation", "Nama grup batas kredit harus berupa teks.", "limit_group");
    const g = row.limit_group.trim();
    if (g.length < 1 || g.length > LIMIT_GROUP_MAX) return ERR("validation", "Grup limit harus 1–" + LIMIT_GROUP_MAX + " karakter.", "limit_group");
  }
  return { ok: true };
}

function validateCategory(row, ctx) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Nama harus diisi.", "name");
  let e = checkLen(row.name, NAME_MAX, "name", "Nama"); if (e) return e;
  if (row.kind !== "expense" && row.kind !== "income") return ERR("validation", "Jenis kategori tidak valid.", "kind");
  if (row.system_key != null && !["fee", "other_expense", "other_income", "owner_capital", "owner_draw"].includes(row.system_key)) {
    return ERR("validation", "system_key tidak valid.", "system_key");
  }
  if (row.budget_group != null && !["need", "want", "saving"].includes(row.budget_group)) {
    return ERR("validation", "Kelompok anggaran tidak valid.", "budget_group");
  }
  if (row.budget_group != null && row.kind !== "expense") {
    return ERR("validation", "Kelompok anggaran hanya untuk pengeluaran.", "budget_group");
  }
  if (row.parent_id != null) {
    const parent = ctx.level1 ? ctx.level1(row.parent_id) : null;
    if (!parent) return ERR("validation", "Kategori induk tidak valid.", "parent_id");
    if (parent.kind !== row.kind) return ERR("validation", "Induk kategori berbeda jenis.", "parent_id");
    if (parent.parent_id) return ERR("validation", "Pilih kategori utama sebagai induk.", "parent_id");
    if (ctx.categoryHasChildren && ctx.categoryHasChildren(row.id)) return ERR("validation", "Kategori yang memiliki subkategori tidak bisa dijadikan subkategori.", "parent_id");
  }
  return { ok: true };
}

function validateTag(row) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Nama harus diisi.", "name");
  const e = checkLen(row.name, TAG_NAME_MAX, "name", "Nama tag"); if (e) return e;
  return { ok: true };
}

function validateTx(row, ctx) {
  if (!isStr(row.id)) return ERR("validation", "ID harus diisi.", "id");
  const kinds = ["expense", "income", "transfer", "adjustment"];
  if (!kinds.includes(row.kind)) return ERR("validation", "Jenis transaksi tidak valid.", "kind");
  if (!isDate(row.date)) return ERR("validation", "Tanggal tidak valid.", "date");
  if (!isInt(row.amount)) return ERR("validation", "Nominal harus angka.", "amount");
  if (row.kind === "adjustment" ? row.amount === 0 : row.amount <= 0) return ERR("validation", "Nominal harus lebih dari 0.", "amount");
  const e = checkLen(row.note || "", NOTE_MAX, "note", "Catatan"); if (e) return e;

  if (row.kind === "expense" || row.kind === "income") {
    if (!row.category_id) return ERR("validation", "Pilih kategori.", "category_id");
    if (row.to_account_id != null) return ERR("validation", "Transaksi ini tidak boleh memiliki dompet tujuan.", "to_account_id");
  } else if (row.kind === "transfer") {
    if (!row.to_account_id) return ERR("validation", "Pilih dompet tujuan.", "to_account_id");
    if (row.to_account_id === row.account_id) return ERR("validation", "Dompet tujuan harus berbeda dari dompet asal.", "to_account_id");
    if (!(row.to_amount > 0)) return ERR("validation", "Nominal tujuan harus lebih dari 0.", "to_amount");
    if (row.category_id != null) return ERR("validation", "Transfer tidak boleh punya kategori.", "category_id");
  } else { // adjustment
    if (row.category_id != null || row.to_account_id != null) return ERR("validation", "Penyesuaian saldo tidak boleh memiliki kategori atau dompet tujuan.", "category_id");
  }
  if (row.member_id && ctx.isLiveMember && !ctx.isLiveMember(row.member_id)) return ERR("validation", "Anggota tidak valid.", "member_id");
  if (row.tag_ids != null) {
    if (!Array.isArray(row.tag_ids)) return ERR("validation", "Tag tidak valid.", "tag_ids");
    if (row.tag_ids.length > 10) return ERR("validation", "Maksimal 10 tag.", "tag_ids");
    if (ctx.isLiveTag) for (const id of row.tag_ids) if (!ctx.isLiveTag(id)) return ERR("validation", "Tag tidak valid.", "tag_ids");
  }
  return { ok: true };
}

function validateBudget(row, ctx) {
  if (!isStr(row.category_id)) return ERR("validation", "Kategori harus diisi.", "category_id");
  if (!isMonth(row.month)) return ERR("validation", "Bulan tidak valid.", "month");
  if (!isInt(row.amount) || row.amount < 0) return ERR("validation", "Anggaran harus berupa bilangan bulat, minimal 0.", "amount");
  const expected = "bud:" + row.category_id + ":" + row.month;
  if (row.id !== expected) return ERR("validation", "ID anggaran tidak valid.", "id");
  return { ok: true };
}

function validateRecurring(row) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Nama harus diisi.", "name");
  let e = checkLen(row.name, NAME_MAX, "name", "Nama"); if (e) return e;
  const kinds = ["expense", "income", "transfer"];
  if (!kinds.includes(row.kind)) return ERR("validation", "Jenis tidak valid.", "kind");
  if (!(row.amount > 0)) return ERR("validation", "Nominal harus lebih dari 0.", "amount");
  const freqs = ["daily", "weekly", "monthly", "yearly"];
  if (!freqs.includes(row.freq)) return ERR("validation", "Frekuensi tidak valid.", "freq");
  if (!isDate(row.start_date)) return ERR("validation", "Tanggal mulai tidak valid.", "start_date");
  if ((row.freq === "monthly" || row.freq === "yearly") && !(row.day_of_month >= 1 && row.day_of_month <= 31)) {
    return ERR("validation", "Pilih tanggal untuk pengulangan bulanan.", "day_of_month");
  }
  if (row.freq === "weekly" && !(row.weekday >= 1 && row.weekday <= 7)) return ERR("validation", "Pilih hari untuk pengulangan mingguan.", "weekday");
  if (row.freq === "yearly" && !(row.month_of_year >= 1 && row.month_of_year <= 12)) return ERR("validation", "Pilih bulan untuk pengulangan tahunan.", "month_of_year");
  if (row.kind === "transfer" && !row.to_account_id) return ERR("validation", "Akun tujuan harus diisi.", "to_account_id");
  if (row.kind !== "transfer" && !row.category_id) return ERR("validation", "Kategori harus diisi.", "category_id");
  return { ok: true };
}

function validateLoan(row, ctx) {
  if (row.direction !== "payable" && row.direction !== "receivable") return ERR("validation", "Jenis pinjaman harus utang atau piutang.", "direction");
  if (!isStr(row.counterparty) || row.counterparty.length === 0) return ERR("validation", "Isi nama pemberi atau penerima pinjaman.", "counterparty");
  const e = checkLen(row.counterparty, PARTY_MAX, "counterparty", "Pihak"); if (e) return e;
  if (!(row.principal > 0)) return ERR("validation", "Pokok pinjaman harus lebih dari 0.", "principal");
  if (!["annuity", "flat", "none"].includes(row.method)) return ERR("validation", "Metode tidak valid.", "method");
  if (row.term_months == null && row.instalment == null) return ERR("validation", "Isi tenor atau cicilan.", "term_months");
  if (!(row.due_day >= 1 && row.due_day <= 31)) return ERR("validation", "Tanggal jatuh tempo tidak valid.", "due_day");
  if (!isDate(row.start_date)) return ERR("validation", "Tanggal mulai tidak valid.", "start_date");
  return { ok: true };
}

function validateGoal(row) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Nama harus diisi.", "name");
  let e = checkLen(row.name, NAME_MAX, "name", "Nama"); if (e) return e;
  if (!(row.target_amount > 0)) return ERR("validation", "Target harus lebih dari 0.", "target_amount");
  return { ok: true };
}

function validateSetting(row) {
  if (!isStr(row.key)) return ERR("validation", "Kunci pengaturan harus diisi.", "key");
  return { ok: true };
}

function validateMember(row) {
  if (!isStr(row.display_name) || row.display_name.length === 0) return ERR("validation", "Nama harus diisi.", "display_name");
  if (!["owner", "admin", "member", "viewer"].includes(row.role)) return ERR("validation", "Peran tidak valid.", "role");
  return { ok: true };
}

function validateLedger(row) {
  if (!isStr(row.name) || row.name.length === 0) return ERR("validation", "Nama harus diisi.", "name");
  const e = checkLen(row.name, NAME_MAX, "name", "Nama"); if (e) return e;
  if (!["household", "single", "organisation"].includes(row.mode)) return ERR("validation", "Mode tidak valid.", "mode");
  return { ok: true };
}

function validateCardStatement(row) {
  if (!isStr(row.account_id)) return ERR("validation", "Pilih dompet.", "account_id");
  if (!isDate(row.period_end)) return ERR("validation", "Tanggal cetak tidak valid.", "period_end");
  if (!(row.amount >= 0)) return ERR("validation", "Nominal harus 0 atau lebih.", "amount");
  if (!isDate(row.due_date)) return ERR("validation", "Tanggal jatuh tempo tidak valid.", "due_date");
  return { ok: true };
}

function validateReceipt(row) {
  if (!isStr(row.id)) return ERR("validation", "ID harus diisi.", "id");
  if (!isStr(row.tx_id)) return ERR("validation", "Transaksi harus diisi.", "tx_id");
  if (!["image/jpeg", "image/png", "image/webp"].includes(row.mime)) return ERR("validation", "Format harus JPEG, PNG, atau WebP.", "mime");
  if (!(row.bytes >= 1 && row.bytes <= 307200)) return ERR("validation", "Berkas terlalu besar (maks. 300 KB).", "bytes");
  if (!isInt(row.width) || !isInt(row.height)) return ERR("validation", "Ukuran gambar tidak valid.", "width");
  return { ok: true };
}
