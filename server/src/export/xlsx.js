// @ts-check
import { COLUMNS } from "./rows.js";
import { balance, balanceBase } from "../domain/balance.js";
import { budgetMonth } from "../domain/budget.js";
import { exponent } from "../domain/currency.js";
import { monthOf, nextMonth } from "../domain/date.js";

const IDR_FMT = '"Rp" #,##0;[Red]-"Rp" #,##0';
const KIND = { cash: "Tunai", bank: "Bank", ewallet: "Dompet digital", credit_card: "Kartu kredit", loan_payable: "Hutang", loan_receivable: "Piutang" };

/** @param {import("exceljs").Worksheet} ws @param {number[]} widths */
function finish(ws, widths) {
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = widths[i] || 14; });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };
}

/**
 * Build the five-sheet workbook (SPEC §5.5) and return it as a Buffer.
 * @param {{rows: Record<string, any>[], tx: any[], data: any, today: string}} p
 */
export async function toXlsx({ rows, tx, data, today }) {
  // Load the heavy workbook dependency only when an export is actually requested.
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Bendahara";
  wb.created = new Date();

  // Transaksi
  const ws = wb.addWorksheet("Transaksi");
  ws.addRow(COLUMNS);
  for (const r of rows) {
    ws.addRow(COLUMNS.map((c) => {
      if (c === "tanggal") { const [y, m, d] = String(r.tanggal).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
      return r[c];
    }));
  }
  ws.getColumn(1).numFmt = "dd mmm yyyy";
  ws.getColumn(10).numFmt = IDR_FMT;
  finish(ws, [13, 13, 18, 18, 22, 22, 14, 10, 12, 16, 10, 34, 18, 7, 38]);

  // Months covered
  const months = [...new Set(tx.map((t) => monthOf(t.date)))].sort();
  const cur = monthOf(today);
  const allMonths = [];
  if (months.length) for (let m = months[0]; m <= cur && allMonths.length < 120; m = nextMonth(m)) allMonths.push(m);

  // Ringkasan
  const rs = wb.addWorksheet("Ringkasan");
  rs.addRow(["bulan", "pemasukan", "pengeluaran", "selisih"]);
  for (const m of allMonths) {
    let inc = 0, exp = 0;
    for (const t of tx) if (monthOf(t.date) === m) { if (t.kind === "income") inc += t.base_amount; else if (t.kind === "expense") exp += t.base_amount; }
    rs.addRow([m, inc, exp, inc - exp]);
  }
  for (const c of [2, 3, 4]) rs.getColumn(c).numFmt = IDR_FMT;
  finish(rs, [10, 18, 18, 18]);

  // Kategori (month x level-1 expense category)
  const ks = wb.addWorksheet("Kategori");
  const top = data.categories.filter((/** @type {any} */ c) => !c.parent_id && c.kind === "expense");
  const parentOf = new Map(data.categories.map((/** @type {any} */ c) => [c.id, c.parent_id || c.id]));
  ks.addRow(["bulan", ...top.map((/** @type {any} */ c) => c.name)]);
  for (const m of allMonths) {
    const sums = new Map();
    for (const t of tx) {
      if (t.kind !== "expense" || monthOf(t.date) !== m) continue;
      const k = parentOf.get(t.category_id) || t.category_id;
      sums.set(k, (sums.get(k) || 0) + t.base_amount);
    }
    ks.addRow([m, ...top.map((/** @type {any} */ c) => sums.get(c.id) || 0)]);
  }
  for (let c = 2; c <= top.length + 1; c++) ks.getColumn(c).numFmt = IDR_FMT;
  finish(ks, [10, ...top.map(() => 16)]);

  // Akun
  const as = wb.addWorksheet("Akun");
  as.addRow(["akun", "jenis", "mata_uang", "saldo", "saldo_idr"]);
  for (const a of data.accounts) {
    const bal = balance(a, data.txs, today);
    const base = balanceBase(a, data.txs, data.rates, today);
    as.addRow([a.name, /** @type {Record<string,string>} */ (KIND)[a.kind] || a.kind, a.currency, bal / Math.pow(10, exponent(a.currency)), base === null ? null : base]);
  }
  as.getColumn(5).numFmt = IDR_FMT;
  as.getColumn(4).numFmt = "#,##0.00";
  finish(as, [24, 16, 10, 16, 18]);

  // Anggaran
  const bs = wb.addWorksheet("Anggaran");
  bs.addRow(["bulan", "kategori", "batas", "terpakai", "sisa"]);
  const names = new Map(data.categories.map((/** @type {any} */ c) => [c.id, c.name]));
  for (const m of allMonths) {
    const bm = budgetMonth({ budgets: data.budgets, categories: data.categories, txs: data.txs }, m);
    for (const i of bm.items) {
      if (i.status === "none") continue;
      // The parent row is already the roll-up (own cap + subcategory caps), so the nested
      // subcategory rows below it are detail only - their numbers are never added to the parent.
      bs.addRow([m, names.get(i.category_id) || "", i.available, i.spent, i.remaining]);
      for (const ch of i.children) bs.addRow([m, (names.get(i.category_id) || "") + " › " + (names.get(ch.category_id) || ""), ch.effective, ch.spent, ch.remaining]);
    }
  }
  for (const c of [3, 4, 5]) bs.getColumn(c).numFmt = IDR_FMT;
  finish(bs, [10, 24, 16, 16, 16]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
