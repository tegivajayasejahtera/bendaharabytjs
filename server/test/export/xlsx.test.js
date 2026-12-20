import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { toXlsx } from "../../src/export/xlsx.js";

let n = 0;
const cat = (id, parent_id = null) => ({ id, parent_id, name: id, kind: "expense", deleted_at: null });
const bud = (category_id, month, amount, extra = {}) => ({ id: "b" + ++n, category_id, month, amount, carry_over: 0, start_month: month === "*" ? "2026-01" : null, deleted_at: null, ...extra });
const tx = (over = {}) => ({ id: "t" + ++n, kind: "expense", date: "2026-12-03", amount: 2000000, base_amount: 2000000, currency: "IDR", account_id: "A", category_id: null, member_id: "m1", deleted_at: null, ...over });

test("toXlsx: sheet Anggaran keeps the rolled-up parent row and lists capped subcategories indented", async () => {
  const categories = [cat("Rumah"), cat("Sewa", "Rumah"), cat("Transport")];
  const txs = [tx({ category_id: "Sewa" })];
  const data = { accounts: [], categories, txs, budgets: [bud("Rumah", "*", 5000000), bud("Sewa", "*", 1400000)], rates: [] };
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await toXlsx({ rows: [], tx: txs, data, today: "2026-12-10" }));
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Transaksi", "Ringkasan", "Kategori", "Akun", "Anggaran"]);
  const ws = wb.getWorksheet("Anggaran");
  const rows = [];
  for (let r = 1; r <= ws.rowCount; r++) rows.push([1, 2, 3, 4, 5].map((c) => ws.getRow(r).getCell(c).value));
  assert.deepEqual(rows, [
    ["bulan", "kategori", "batas", "terpakai", "sisa"],
    // Parent: the roll-up (own 5jt + subcategory 1,4jt), spending already includes the subcategory.
    ["2026-12", "Rumah", 6400000, 2000000, 4400000],
    // Subcategory: detail row, indented name, never added to the parent row above.
    ["2026-12", "Rumah \u203a Sewa", 1400000, 2000000, -600000],
  ]);
});
