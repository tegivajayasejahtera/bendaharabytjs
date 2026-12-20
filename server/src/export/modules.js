// @ts-check
// Module exports for Bendahara v3: every exportable data module, space-scoped and visibility-aware.
import { COLUMNS, buildRows } from "./rows.js";
import { publicRole } from "../v3/spaces.js";

/** Allowlisted `module` query values (default remains transactions). */
export const EXPORT_MODULES = [
  "transactions", "accounts", "categories", "budgets", "tags", "members", "assets", "investments",
  "investment-trades", "dca", "schedule", "journal", "info", "simulations", "settings", "rates",
];

/** Sheets of GET /api/export/all.xlsx in order (rates are module-only). */
export const ALL_MODULE_ORDER = [
  "transactions", "accounts", "categories", "budgets", "tags", "members", "assets", "investments",
  "investment-trades", "dca", "schedule", "journal", "info", "simulations", "settings",
];

/** @type {Record<string, {sheet: string, file: string}>} */
export const MODULE_META = {
  transactions: { sheet: "Transaksi", file: "transaksi" },
  accounts: { sheet: "Akun", file: "akun" },
  categories: { sheet: "Kategori", file: "kategori" },
  budgets: { sheet: "Anggaran", file: "anggaran" },
  tags: { sheet: "Tag", file: "tag" },
  members: { sheet: "Anggota", file: "anggota" },
  assets: { sheet: "Aset", file: "aset" },
  investments: { sheet: "Investasi", file: "investasi" },
  "investment-trades": { sheet: "TransaksiInvestasi", file: "transaksi-investasi" },
  dca: { sheet: "DCA", file: "dca" },
  schedule: { sheet: "Jadwal", file: "jadwal" },
  journal: { sheet: "Jurnal", file: "jurnal" },
  info: { sheet: "Info", file: "info" },
  simulations: { sheet: "Simulasi", file: "simulasi" },
  settings: { sheet: "Pengaturan", file: "pengaturan" },
  rates: { sheet: "Kurs", file: "kurs" },
};

export const TX_MODULE_COLUMNS = [...COLUMNS, "persetujuan"];

const ACCOUNT_KIND = { cash: "Tunai", bank: "Bank", ewallet: "Dompet digital", credit_card: "Kartu kredit", loan_payable: "Hutang", loan_receivable: "Piutang" };
const CATEGORY_KIND = { expense: "Pengeluaran", income: "Pemasukan" };

/**
 * Settings keys safe to export: no hash fields, secrets, PINs, tokens or passwords.
 * @param {unknown} key
 */
export function isSafeSettingKey(key) {
  const k = String(key || "").toLowerCase();
  if (k.endsWith("_hash")) return false;
  for (const bad of ["secret", "pin", "token", "password"]) if (k.includes(bad)) return false;
  return true;
}

/** @param {string} a @param {string} b */
function elapsedMonths(a, b) {
  const [fy, fm, fd] = a.split("-").map(Number);
  const [ty, tm, td] = b.split("-").map(Number);
  let m = (ty - fy) * 12 + (tm - fm);
  if (td < fd) m -= 1;
  return Math.max(0, m);
}

/**
 * Same valuation math the Aset & Investasi module shows (wealth.js).
 * @param {any} row @param {string} today
 */
export function assetValuation(row, today) {
  const months = elapsedMonths(String(row.purchase_date), today);
  const purchase = Number(row.purchase_value || 0);
  let value;
  if (row.current_value !== null && row.current_value !== undefined) value = Number(row.current_value);
  else if (row.depreciation_method === "none") value = purchase;
  else if (row.depreciation_method === "straight_line") {
    if (row.useful_life_months) value = Math.max(0, Math.round(purchase * (1 - Math.min(1, months / Number(row.useful_life_months)))));
    else value = Math.max(0, Math.round(purchase * (1 - (Number(row.depreciation_rate || 0) / 100) * (months / 12))));
  } else if (row.depreciation_method === "declining") {
    value = Math.max(0, Math.round(purchase * Math.pow(1 - Number(row.depreciation_rate || 0) / 100, months / 12)));
  } else value = purchase;
  const share = Number(row.ownership_share ?? 100);
  return { value, family_value: Math.round(value * share / 100) };
}

/** @param {import("node:sqlite").DatabaseSync} db @param {string} ledgerId */
function maps(db, ledgerId) {
  const members = new Map(/** @type {any[]} */ (db.prepare("SELECT id, display_name FROM members WHERE ledger_id = ?").all(ledgerId)).map((m) => [m.id, m.display_name]));
  const accounts = new Map(/** @type {any[]} */ (db.prepare("SELECT id, name FROM accounts WHERE ledger_id = ?").all(ledgerId)).map((a) => [a.id, a.name]));
  const categories = new Map(/** @type {any[]} */ (db.prepare("SELECT id, name FROM categories WHERE ledger_id = ?").all(ledgerId)).map((c) => [c.id, c.name]));
  const investments = new Map(/** @type {any[]} */ (db.prepare("SELECT id, name, symbol FROM investments WHERE ledger_id = ?").all(ledgerId)).map((i) => [i.id, i]));
  return { members, accounts, categories, investments };
}

/** @param {any} v @param {any} fallback */
function parseJson(v, fallback) {
  if (typeof v !== "string") return v === undefined ? fallback : v;
  try { return JSON.parse(v); } catch { return fallback; }
}

/** @param {unknown} v */
function cell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return JSON.stringify(v);
}

/**
 * Build rows for one export module.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {{ledgerId: string, memberId: string, userId: string, today: string, ledger: any}} ctx
 * @param {string} module
 * @param {{from?: string | null, to?: string | null}} [range]
 * @returns {{module: string, sheet: string, columns: string[], rows: Record<string, any>[]}}
 */
export function buildModule(db, ctx, module, range = {}) {
  const { ledgerId, memberId, userId, today } = ctx;
  const ledger = ctx.ledger || /** @type {any} */ (db.prepare("SELECT * FROM ledgers WHERE id = ?").get(ledgerId));
  const m = maps(db, ledgerId);
  const meta = MODULE_META[module];
  if (!meta) throw new Error("unknown export module: " + module);
  /** @type {Record<string, any>[]} */
  let rows = [];
  /** @type {string[]} */
  let columns = [];

  if (module === "transactions") {
    columns = TX_MODULE_COLUMNS;
    rows = buildRows(db, ledgerId, range, { allApproval: true }).rows;
  } else if (module === "accounts") {
    columns = ["id", "nama", "jenis", "mata_uang", "saldo_awal", "tanggal_saldo_awal", "pemilik", "ikon", "warna", "masuk_total", "batas_kredit", "kelompok_batas", "tanggal_cetak", "tanggal_jatuh_tempo", "persen_minimum", "minimum_pembayaran", "catatan", "urutan", "diarsipkan"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY sort, id").all(ledgerId));
    rows = list.map((a) => ({
      id: a.id, nama: a.name, jenis: /** @type {Record<string,string>} */ (ACCOUNT_KIND)[a.kind] || a.kind,
      mata_uang: a.currency, saldo_awal: a.opening_balance, tanggal_saldo_awal: a.opening_date,
      pemilik: a.owner_member_id ? (m.members.get(a.owner_member_id) || "") : "",
      ikon: a.icon, warna: a.colour, masuk_total: Number(a.include_in_total ?? 1),
      batas_kredit: cell(a.credit_limit), kelompok_batas: a.limit_group || "",
      tanggal_cetak: cell(a.statement_day), tanggal_jatuh_tempo: cell(a.due_day),
      persen_minimum: a.min_payment_pct, minimum_pembayaran: a.min_payment_floor,
      catatan: a.note || "", urutan: a.sort, diarsipkan: Number(a.archived || 0),
    }));
  } else if (module === "categories") {
    columns = ["id", "id_induk", "jenis", "nama", "ikon", "warna", "kunci_sistem", "kelompok_anggaran", "urutan", "diarsipkan"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM categories WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY kind, sort, id").all(ledgerId));
    rows = list.map((c) => ({
      id: c.id, id_induk: c.parent_id || "", jenis: /** @type {Record<string,string>} */ (CATEGORY_KIND)[c.kind] || c.kind,
      nama: c.name, ikon: c.icon, warna: c.colour, kunci_sistem: c.system_key || "",
      kelompok_anggaran: c.budget_group || "", urutan: c.sort, diarsipkan: Number(c.archived || 0),
    }));
  } else if (module === "budgets") {
    columns = ["id", "kategori_id", "kategori", "bulan", "nominal", "bawa_sisa", "mulai_bulan"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY month, category_id, id").all(ledgerId));
    rows = list.map((b) => ({
      id: b.id, kategori_id: b.category_id, kategori: m.categories.get(b.category_id) || "", bulan: b.month,
      nominal: b.amount, bawa_sisa: Number(b.carry_over || 0), mulai_bulan: b.start_month || "",
    }));
  } else if (module === "tags") {
    columns = ["id", "nama", "warna"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM tags WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE, id").all(ledgerId));
    rows = list.map((t) => ({ id: t.id, nama: t.name, warna: t.colour }));
  } else if (module === "members") {
    columns = ["id", "nama", "peran", "warna", "urutan", "bergabung", "email"];
    const selfEmail = /** @type {any} */ (db.prepare("SELECT email FROM users WHERE id = ?").get(userId));
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM members WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY sort, created_at, id").all(ledgerId));
    rows = list.map((u) => ({
      id: u.id, nama: u.display_name, peran: publicRole(ledger.mode, u.role), warna: u.colour, urutan: u.sort,
      bergabung: u.created_at || "",
      // Minimal PII: only the current user's own email is ever exported.
      email: u.user_id === userId && selfEmail ? (selfEmail.email || "") : "",
    }));
  } else if (module === "assets") {
    columns = ["id", "nama", "jenis", "kategori", "ikon", "warna", "harga_beli", "tanggal_beli", "nilai_sekarang", "metode_penyusutan", "tarif_penyusutan", "umur_manfaat_bulan", "porsi_kepemilikan", "akun_kewajiban", "catatan", "nilai", "nilai_keluarga"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM assets WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    rows = list.map((a) => {
      const val = assetValuation(a, today);
      return {
        id: a.id, nama: a.name, jenis: a.kind, kategori: a.category, ikon: a.icon, warna: a.colour,
        harga_beli: a.purchase_value, tanggal_beli: a.purchase_date, nilai_sekarang: cell(a.current_value),
        metode_penyusutan: a.depreciation_method, tarif_penyusutan: a.depreciation_rate,
        umur_manfaat_bulan: cell(a.useful_life_months), porsi_kepemilikan: a.ownership_share,
        akun_kewajiban: a.liability_account_id || "", catatan: a.note || "",
        nilai: val.value, nilai_keluarga: val.family_value,
      };
    });
  } else if (module === "investments") {
    columns = ["id", "jenis", "simbol", "nama", "satuan", "sumber_harga", "jumlah", "harga_rata_rata", "harga_sekarang", "harga_diperbarui", "target_persen", "akun_id", "catatan", "nilai_pasar", "biaya_perolehan", "keuntungan_belum_terealisasi", "persentase_keuntungan", "jumlah_transaksi"];
    const counts = new Map(/** @type {any[]} */ (db.prepare("SELECT investment_id, COUNT(*) AS n FROM investment_trades WHERE ledger_id = ? AND deleted_at IS NULL GROUP BY investment_id").all(ledgerId)).map((r) => [r.investment_id, Number(r.n)]));
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM investments WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    rows = list.map((i) => {
      const qty = Number(i.quantity || 0);
      const avg = Number(i.avg_cost || 0);
      const price = i.current_price === null || i.current_price === undefined ? avg : Number(i.current_price);
      const market = Math.round(qty * price);
      const cost = Math.round(qty * avg);
      const unrealized = market - cost;
      return {
        id: i.id, jenis: i.type, simbol: i.symbol, nama: i.name, satuan: i.unit, sumber_harga: i.price_source,
        jumlah: qty, harga_rata_rata: avg, harga_sekarang: price, harga_diperbarui: i.price_updated_at || "",
        target_persen: cell(i.target_pct), akun_id: i.account_id || "", catatan: i.note || "",
        nilai_pasar: market, biaya_perolehan: cost, keuntungan_belum_terealisasi: unrealized,
        persentase_keuntungan: cost > 0 ? Math.round((unrealized / cost) * 10000) / 100 : 0,
        jumlah_transaksi: counts.get(i.id) || 0,
      };
    });
  } else if (module === "investment-trades") {
    columns = ["id", "investasi_id", "simbol", "nama_investasi", "jenis", "tanggal", "jumlah", "harga", "nominal", "catatan"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM investment_trades WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY date, created_at, id").all(ledgerId));
    rows = list.map((t) => {
      const inv = m.investments.get(t.investment_id);
      return {
        id: t.id, investasi_id: t.investment_id, simbol: inv ? inv.symbol : "", nama_investasi: inv ? inv.name : "",
        jenis: t.kind, tanggal: t.date, jumlah: Number(t.quantity || 0), harga: Number(t.price || 0),
        nominal: Number(t.amount || 0), catatan: t.note || "",
      };
    });
  } else if (module === "dca") {
    columns = ["id", "investasi_id", "nama_investasi", "nama", "nominal", "frekuensi", "tanggal", "hari", "aktif", "catatan"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM dca_plans WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    rows = list.map((d) => {
      const inv = d.investment_id ? m.investments.get(d.investment_id) : null;
      return {
        id: d.id, investasi_id: d.investment_id || "", nama_investasi: inv ? inv.name : "", nama: d.name,
        nominal: Number(d.amount || 0), frekuensi: d.frequency, tanggal: cell(d.day_of_month),
        hari: cell(d.weekday), aktif: Number(d.active || 0), catatan: d.note || "",
      };
    });
  } else if (module === "schedule") {
    columns = ["id", "judul", "tanggal", "jam_mulai", "jam_selesai", "anggota_id", "anggota", "perkiraan_nominal", "catatan", "dibuat_oleh", "dibuat_pada", "diperbarui_pada"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM schedule_events WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY date, start_time, created_at, id").all(ledgerId));
    rows = list.map((s) => ({
      id: s.id, judul: s.title, tanggal: s.date, jam_mulai: s.start_time || "", jam_selesai: s.end_time || "",
      anggota_id: s.member_id || "", anggota: s.member_id ? (m.members.get(s.member_id) || "") : "",
      perkiraan_nominal: Number(s.estimated_amount || 0), catatan: s.note || "",
      dibuat_oleh: s.created_by || "", dibuat_pada: s.created_at || "", diperbarui_pada: s.updated_at || "",
    }));
  } else if (module === "journal") {
    columns = ["id", "judul", "isi", "visibilitas", "penulis_id", "penulis", "kunci_prompt", "dibuat_pada", "diperbarui_pada"];
    // Shared entries + the current member's own private entries only.
    const list = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM journal_entries WHERE ledger_id = ? AND deleted_at IS NULL AND (visibility = 'shared' OR author_member_id = ?) ORDER BY created_at DESC, id DESC"
    ).all(ledgerId, memberId));
    rows = list.map((j) => ({
      id: j.id, judul: j.title, isi: j.body || "", visibilitas: j.visibility,
      penulis_id: j.author_member_id, penulis: m.members.get(j.author_member_id) || "",
      kunci_prompt: j.prompt_key || "", dibuat_pada: j.created_at || "", diperbarui_pada: j.updated_at || "",
    }));
  } else if (module === "info") {
    columns = ["id", "judul", "kategori", "isi", "kontak", "visibilitas", "pemilik_id", "pemilik", "dibuat_pada", "diperbarui_pada"];
    // Shared entries + the current member's own private entries only.
    const list = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM info_items WHERE ledger_id = ? AND deleted_at IS NULL AND (visibility = 'shared' OR owner_member_id = ?) ORDER BY updated_at DESC, id DESC"
    ).all(ledgerId, memberId));
    rows = list.map((i) => ({
      id: i.id, judul: i.title, kategori: i.category || "", isi: i.content || "", kontak: i.contact || "",
      visibilitas: i.visibility, pemilik_id: i.owner_member_id, pemilik: m.members.get(i.owner_member_id) || "",
      dibuat_pada: i.created_at || "", diperbarui_pada: i.updated_at || "",
    }));
  } else if (module === "simulations") {
    columns = ["id", "judul", "bulan", "label_a", "upfront_a", "bulanan_a", "label_b", "upfront_b", "bulanan_b", "dibuat_pada", "diperbarui_pada"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM simulations WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC").all(ledgerId));
    rows = list.map((s) => ({
      id: s.id, judul: s.title, bulan: s.months, label_a: s.option_a_label, upfront_a: s.option_a_upfront,
      bulanan_a: s.option_a_monthly, label_b: s.option_b_label, upfront_b: s.option_b_upfront,
      bulanan_b: s.option_b_monthly, dibuat_pada: s.created_at || "", diperbarui_pada: s.updated_at || "",
    }));
  } else if (module === "settings") {
    columns = ["kunci", "nilai", "anggota_id", "anggota"];
    const list = /** @type {any[]} */ (db.prepare("SELECT * FROM settings WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY key COLLATE NOCASE, id").all(ledgerId));
    rows = list.filter((s) => isSafeSettingKey(s.key)).map((s) => {
      const parsed = parseJson(s.value, s.value);
      return {
        kunci: s.key, nilai: cell(parsed),
        anggota_id: s.member_id || "", anggota: s.member_id ? (m.members.get(s.member_id) || "") : "",
      };
    });
  } else if (module === "rates") {
    columns = ["tanggal", "mata_uang", "kurs", "sumber", "diambil_pada"];
    // Global auto rows plus this ledger's own rows; a manual row wins on the same date+code.
    const raw = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM currency_rates WHERE ledger_id IN ('*', ?) ORDER BY date, code, CASE source WHEN 'manual' THEN 0 ELSE 1 END"
    ).all(ledgerId));
    const best = new Map();
    for (const r of raw) {
      const key = r.date + "|" + r.code;
      const prev = best.get(key);
      if (!prev || (r.source === "manual" && prev.source !== "manual")) best.set(key, r);
    }
    rows = [...best.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.code < b.code ? -1 : a.code > b.code ? 1 : 0)).map((r) => ({
      tanggal: r.date, mata_uang: r.code, kurs: r.rate, sumber: r.source, diambil_pada: r.fetched_at || "",
    }));
  }

  return { module, sheet: meta.sheet, columns, rows };
}

/**
 * Build every module for the multi-sheet all.xlsx workbook (rates excluded).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {{ledgerId: string, memberId: string, userId: string, today: string, ledger: any}} ctx
 * @param {{from?: string | null, to?: string | null}} [range]
 */
export function buildAllModules(db, ctx, range = {}) {
  return ALL_MODULE_ORDER.map((module) => buildModule(db, ctx, module, range));
}
