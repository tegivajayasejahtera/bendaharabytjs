// @ts-check
import { toApiRow } from "../db/entities.js";

/** Column headers shared by CSV and the XLSX "Transaksi" sheet (SPEC §5.5). */
export const COLUMNS = ["tanggal", "jenis", "akun", "ke_akun", "kategori", "subkategori", "nominal", "mata_uang", "kurs", "nominal_idr", "oleh", "catatan", "tag", "struk", "id"];

const JENIS = { expense: "Pengeluaran", income: "Pemasukan", transfer: "Transfer", adjustment: "Penyesuaian" };
const PERSETUJUAN = { approved: "disetujui", pending: "menunggu", rejected: "ditolak" };

/**
 * Build the export rows (live transactions ordered by date, created_at) with human-readable names.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} ledgerId
 * @param {{from?: string | null, to?: string | null}} range
 * @param {{allApproval?: boolean}} [opts] allApproval keeps pending/rejected rows (module/all exports)
 * @returns {{rows: Record<string, any>[], tx: any[]}}
 */
export function buildRows(db, ledgerId, range, opts = {}) {
  const where = ["ledger_id = ?", "deleted_at IS NULL"];
  if (!opts.allApproval) where.push("approval_status = 'approved'");
  /** @type {any[]} */
  const params = [ledgerId];
  if (range.from) { where.push("date >= ?"); params.push(range.from); }
  if (range.to) { where.push("date <= ?"); params.push(range.to); }
  const txs = /** @type {any[]} */ (db.prepare("SELECT * FROM transactions WHERE " + where.join(" AND ") + " ORDER BY date, created_at, id").all(...params))
    .map((r) => toApiRow("transactions", { ...r }));
  const byId = (/** @type {string} */ t) => new Map(/** @type {any[]} */ (db.prepare("SELECT * FROM " + t + " WHERE ledger_id = ?").all(ledgerId)).map((r) => [r.id, r]));
  const accounts = byId("accounts");
  const categories = byId("categories");
  const tags = byId("tags");
  const members = new Map(/** @type {any[]} */ (db.prepare("SELECT id, display_name FROM members WHERE ledger_id = ?").all(ledgerId)).map((r) => [r.id, r.display_name]));
  const receiptCount = new Map(/** @type {any[]} */ (db.prepare("SELECT tx_id, COUNT(*) AS n FROM receipts WHERE ledger_id = ? AND deleted_at IS NULL GROUP BY tx_id").all(ledgerId)).map((r) => [r.tx_id, r.n]));
  const accName = (/** @type {string|null} */ id) => {
    if (!id) return "";
    const a = accounts.get(id);
    return a ? a.name + (a.deleted_at ? " (dihapus)" : "") : "(dihapus)";
  };
  const rows = txs.map((t) => {
    let kategori = "", sub = "";
    if (t.category_id) {
      const c = categories.get(t.category_id);
      if (!c) kategori = "(dihapus)";
      else {
        const label = c.name + (c.deleted_at ? " (dihapus)" : "");
        const p = c.parent_id ? categories.get(c.parent_id) : null;
        if (p) { kategori = p.name + (p.deleted_at ? " (dihapus)" : ""); sub = label; } else kategori = label;
      }
    }
    // Signed: expense and transfer-out negative; income positive; adjustments keep their own sign.
    const sign = t.kind === "expense" || t.kind === "transfer" ? -1 : 1;
    return {
      tanggal: t.date,
      jenis: /** @type {Record<string,string>} */ (JENIS)[t.kind] || t.kind,
      akun: accName(t.account_id),
      ke_akun: accName(t.to_account_id),
      kategori,
      subkategori: sub,
      nominal: sign * t.amount,
      mata_uang: t.currency,
      kurs: t.rate_to_base,
      nominal_idr: sign * t.base_amount,
      oleh: members.get(t.member_id) || "",
      catatan: t.note || "",
      tag: (t.tag_ids || []).map((id) => (tags.get(id) || {}).name).filter(Boolean).join(";"),
      struk: receiptCount.get(t.id) || 0,
      id: t.id,
      persetujuan: /** @type {Record<string,string>} */ (PERSETUJUAN)[t.approval_status || "approved"] || t.approval_status || "approved",
    };
  });
  return { rows, tx: txs };
}
