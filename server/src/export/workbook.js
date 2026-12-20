// @ts-check
// Generic module / full-backup workbook builder (Bendahara v3 exports).

const IDR_FMT = '"Rp" #,##0;[Red]-"Rp" #,##0';
const AMOUNT_COLUMNS = new Set([
  "nominal", "nominal_idr", "saldo_awal", "batas_kredit", "minimum_pembayaran", "batas", "harga_beli",
  "nilai_sekarang", "nilai", "nilai_keluarga", "harga_rata_rata", "harga_sekarang", "nilai_pasar",
  "biaya_perolehan", "keuntungan_belum_terealisasi", "harga", "perkiraan_nominal", "upfront_a",
  "bulanan_a", "upfront_b", "bulanan_b",
]);
const TEXT_WIDTH_COLUMNS = new Set(["catatan", "isi", "konten", "isi_pesan"]);

/** @param {unknown} v */
function textOf(v) {
  if (v === null || v === undefined) return "";
  return typeof v === "string" ? v : String(v);
}

/**
 * Append one module as a worksheet: bold frozen header, autofilter, sensible widths and IDR formats.
 * @param {import("exceljs").Workbook} wb
 * @param {{sheet: string, columns: string[], rows: Record<string, any>[]}} mod
 */
function addModuleSheet(wb, mod) {
  const ws = wb.addWorksheet(mod.sheet);
  ws.addRow(mod.columns);
  for (const r of mod.rows) ws.addRow(mod.columns.map((c) => (r[c] === undefined ? null : r[c])));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.alignment = { vertical: "middle" };
  head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F3F5" } }; });
  ws.columns.forEach((col, i) => {
    const name = mod.columns[i] || "";
    let width = name.length + 2;
    for (const r of mod.rows) {
      const s = textOf(r[name]);
      if (s.length > width) width = s.length;
      if (width > 44) break;
    }
    col.width = Math.min(44, Math.max(TEXT_WIDTH_COLUMNS.has(name) ? 28 : 10, width));
    if (AMOUNT_COLUMNS.has(name)) col.numFmt = IDR_FMT;
  });
  if (mod.columns.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: mod.columns.length } };
  return ws;
}

/**
 * Single-module workbook (GET /api/export.xlsx?module=...).
 * @param {{sheet: string, columns: string[], rows: Record<string, any>[]}} mod
 */
export async function toModuleXlsx(mod) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Bendahara";
  wb.created = new Date();
  addModuleSheet(wb, mod);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Full-backup workbook (GET /api/export/all.xlsx) with one sheet per module.
 * @param {{sheet: string, columns: string[], rows: Record<string, any>[]}[]} mods
 */
export async function toAllXlsx(mods) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Bendahara";
  wb.created = new Date();
  for (const mod of mods) addModuleSheet(wb, mod);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
