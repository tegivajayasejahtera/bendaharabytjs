// @ts-check
// v3 capture features: import template, import preview (CSV/XLSX) and optional BYOK receipt scan.
import { ApiError, badRequest } from "../../http/errors.js";
import { sendJson, sendBuffer } from "../../http/respond.js";
import { readBody, parseMultipart } from "../../http/multipart.js";
import { isValidDate, requireWriter } from "./util.js";

const IMPORT_HEADERS = ["date", "kind", "amount", "account", "category", "note", "tags"];
// Example rows leave account/category blank so the same template is valid in every space:
// the server falls back to the first cash/bank/ewallet wallet and the default category.
const CSV_EXAMPLE_ROWS = [
  "2026-01-15,expense,25000,,,Contoh pengeluaran,harian|kantor",
  "2026-01-25,income,5000000,,,Contoh pemasukan,gaji|bulanan",
];
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_SCAN_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_ROWS = 1000;

/** Count the most likely delimiter outside quotes on the first line. @param {string} src */
function detectDelimiter(src) {
  let first = "";
  let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"') { inQ = !inQ; first += ch; continue; }
    if (!inQ && (ch === "\n" || ch === "\r")) break;
    first += ch;
  }
  const count = (/** @type {string} */ d) => {
    let n = 0, q = false;
    for (const ch of first) {
      if (ch === '"') q = !q;
      else if (!q && ch === d) n++;
    }
    return n;
  };
  const candidates = [",", ";", "\t"];
  let best = ",", bestN = 0;
  for (const d of candidates) {
    const n = count(d);
    if (n > bestN) { best = d; bestN = n; }
  }
  return best;
}

/**
 * Parse CSV text (RFC-style quotes, embedded newlines, CRLF) into rows of string fields.
 * @param {string} text
 * @returns {string[][]}
 */
function parseCsv(text) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const delim = detectDelimiter(src);
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === "") { inQuotes = true; i++; continue; }
    if (ch === delim) { row.push(field); field = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = ""; rows.push(row); row = [];
      i++; continue;
    }
    field += ch; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}

/** @param {unknown} v */
function cellToText(v) {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    // Local components keep the calendar day stable for both local-midnight and UTC-midnight dates in WIB/WITA.
    const y = v.getFullYear(), m = String(v.getMonth() + 1).padStart(2, "0"), d = String(v.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }
  if (typeof v === "object") {
    const o = /** @type {any} */ (v);
    if (Array.isArray(o.richText)) return o.richText.map((/** @type {any} */ x) => x.text || "").join("");
    if (o.result !== undefined) return cellToText(o.result);
    if (o.text !== undefined) return cellToText(o.text);
    return "";
  }
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  return String(v);
}

/** @param {unknown} raw */
function parseAmount(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) && Number.isInteger(raw) && raw > 0 && Number.isSafeInteger(raw) ? raw : null;
  let s = String(raw ?? "").trim().replace(/\s+/g, "");
  if (!s) return null;
  if (/^\d+$/.test(s)) { const n = Number(s); return Number.isSafeInteger(n) && n > 0 ? n : null; }
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) { const n = Number(s.replace(/\./g, "")); return Number.isSafeInteger(n) && n > 0 ? n : null; }
  return null;
}

/** @param {string} raw */
function parseTags(raw) {
  const out = [];
  const seen = new Set();
  for (const part of String(raw || "").split(/[|;]/)) {
    const t = part.trim().replace(/^#+/, "").slice(0, 40);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 20) break;
  }
  return out;
}

/** @param {Buffer} buf */
function imageMime(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** @param {string} text */
function extractModelJson(text) {
  let s = String(text || "").trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try { return JSON.parse(s); } catch { /* try substring */ }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch { /* invalid */ }
  }
  return null;
}

/** @param {unknown} v */
function toRupiah(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : null;
  if (typeof v === "string") {
    const s = v.replace(/rp/gi, "").replace(/[\s.]/g, "").replace(/,00$/, "");
    if (/^\d+$/.test(s)) { const n = Number(s); return Number.isSafeInteger(n) ? n : null; }
  }
  return null;
}

/** @param {import("../../http/router.js").Router} router @param {any} app */
export function registerCaptureFeatures(router, app) {
  const { db } = app;

  // ---- Import template ----
  router.add("GET", "/api/import/template", async (/** @type {any} */ c) => {
    const format = String(c.query.get("format") || "csv").toLowerCase();
    if (format === "csv") {
      const body = [IMPORT_HEADERS.join(","), ...CSV_EXAMPLE_ROWS].join("\n") + "\n";
      return sendBuffer(c.res, 200, body, "text/csv; charset=utf-8", {
        "Content-Disposition": 'attachment; filename="bendahara-import-template.csv"',
        "Cache-Control": "no-store",
      });
    }
    if (format !== "xlsx") throw badRequest("Format harus csv atau xlsx.", "format");
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    wb.creator = "Bendahara";
    wb.created = new Date();
    const ws = wb.addWorksheet("Transaksi");
    ws.addRow(IMPORT_HEADERS);
    ws.addRow(["2026-01-15", "expense", 25000, "", "", "Contoh pengeluaran", "harian|kantor"]);
    ws.addRow(["2026-01-25", "income", 5000000, "", "", "Contoh pemasukan", "gaji|bulanan"]);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.columns.forEach((col, i) => { col.width = [12, 10, 14, 18, 24, 32, 20][i] || 16; });
    const guide = wb.addWorksheet("Petunjuk");
    const guideLines = [
      ["Petunjuk impor transaksi"],
      ["1. Isi satu baris per transaksi di lembar Transaksi. Jangan ubah nama kolom di baris pertama."],
      ["2. date: format YYYY-MM-DD, contoh 2026-01-15."],
      ["3. kind: expense (pengeluaran) atau income (pemasukan)."],
      ["4. amount: bilangan bulat rupiah tanpa titik atau koma, contoh 25000."],
      ["5. account: nama dompet yang sudah ada. Kosongkan untuk memakai dompet default."],
      ["6. category: nama kategori yang sesuai jenis transaksi. Kosongkan untuk kategori Lain-lain."],
      ["7. note: catatan bebas (maksimal 500 karakter)."],
      ["8. tags: pisahkan dengan | atau ;, contoh harian|kantor."],
      ["9. Maksimal 1000 baris per impor dan ukuran berkas maksimal 5 MB."],
      ["10. Impor ini hanya pratinjau; data baru tersimpan setelah kamu mengonfirmasi."],
    ];
    for (const line of guideLines) guide.addRow(line);
    guide.getRow(1).font = { bold: true };
    guide.getColumn(1).width = 100;
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    sendBuffer(c.res, 200, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", {
      "Content-Disposition": 'attachment; filename="bendahara-import-template.xlsx"',
      "Cache-Control": "no-store",
    });
  });

  // ---- Import preview ----
  router.add("POST", "/api/import/preview", async (/** @type {any} */ c) => {
    requireWriter(c);
    app.limiter.consume("import-preview:" + c.ident.user.id, 20, 10 * 60 * 1000);
    const ct = String(c.req.headers["content-type"] || "");
    if (!ct.toLowerCase().startsWith("multipart/form-data")) throw badRequest("Unggah berkas sebagai multipart/form-data.", "file");
    const rawBody = await readBody(c.req, MAX_IMPORT_BYTES + 256 * 1024);
    const { files } = parseMultipart(rawBody, ct);
    const file = files.file || Object.values(files)[0];
    if (!file) throw badRequest("Berkas impor wajib diunggah.", "file");
    if (file.data.length === 0) throw badRequest("Berkas kosong.", "file");
    if (file.data.length > MAX_IMPORT_BYTES) throw new ApiError(413, "too_large", "Berkas impor maksimal 5 MB.");
    const lowerName = String(file.filename || "").toLowerCase();
    const isXlsx = lowerName.endsWith(".xlsx") || lowerName.endsWith(".xlsm") || String(file.type || "").includes("spreadsheetml");

    /** @type {{rowNumber: number, vals: string[]}[]} */
    let grid = [];
    if (isXlsx) {
      const { default: ExcelJS } = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      try { await wb.xlsx.load(file.data); }
      catch { throw badRequest("Berkas XLSX tidak bisa dibaca.", "file"); }
      const ws = wb.worksheets[0];
      if (!ws) throw badRequest("Tidak ada lembar kerja dalam berkas XLSX.", "file");
      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const vals = [];
        const count = row.cellCount || 0;
        for (let ci = 1; ci <= count; ci++) vals.push(cellToText(row.getCell(ci).value));
        grid.push({ rowNumber, vals });
      });
    } else {
      let text = "";
      try { text = new TextDecoder("utf-8", { fatal: false }).decode(file.data); } catch { throw badRequest("Berkas CSV tidak bisa dibaca.", "file"); }
      if (text.includes("\uFFFD") && !/^[\x00-\x7F]*$/.test(text.slice(0, 200))) {
        // Fall back to latin-1 for legacy spreadsheet exports; utf-8 stays the default.
        text = file.data.toString("latin1");
      }
      const rows = parseCsv(text);
      grid = rows.map((vals, i) => ({ rowNumber: i + 1, vals }));
    }
    if (!grid.length) throw badRequest("Berkas kosong.", "file");
    const headerVals = grid[0].vals.map((h) => String(h || "").trim().toLowerCase());
    /** @type {Record<string, number>} */
    const col = {};
    for (const name of IMPORT_HEADERS) col[name] = headerVals.indexOf(name);
    const missing = ["date", "kind", "amount"].filter((k) => col[k] < 0);
    if (missing.length) throw badRequest("Kolom wajib yang belum ada: " + missing.join(", ") + ".", "file");
    const dataRows = grid.slice(1).filter((r) => r.vals.some((x) => String(x ?? "").trim() !== ""));
    if (dataRows.length > MAX_IMPORT_ROWS) throw badRequest("Maksimal " + MAX_IMPORT_ROWS + " baris dalam satu impor.", "file");

    const ledgerId = c.ident.ledgerId;
    const accounts = /** @type {any[]} */ (db.prepare("SELECT id, name, kind, currency, archived FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY sort, created_at").all(ledgerId))
      .map((a) => ({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, archived: !!a.archived }));
    const categories = /** @type {any[]} */ (db.prepare("SELECT id, name, kind, system_key, budget_group, archived FROM categories WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY sort, name").all(ledgerId))
      .map((x) => ({ id: x.id, name: x.name, kind: x.kind, system_key: x.system_key ?? null, budget_group: x.budget_group ?? null, archived: !!x.archived }));
    const activeAccounts = accounts.filter((a) => !a.archived);
    const activeCats = categories.filter((x) => !x.archived);
    const defaultAccount = activeAccounts.find((a) => ["cash", "bank", "ewallet"].includes(a.kind)) || null;

    const rows = dataRows.map(({ rowNumber, vals }) => {
      const get = (/** @type {string} */ name) => {
        const idx = col[name];
        if (idx < 0 || idx >= vals.length) return "";
        return String(vals[idx] ?? "");
      };
      const rawDate = get("date").trim();
      const rawKind = get("kind").trim().toLowerCase();
      const rawAmount = get("amount").trim();
      const rawAccount = get("account").trim();
      const rawCategory = get("category").trim();
      const rawNote = get("note");
      const rawTags = get("tags");
      /** @type {string[]} */
      const errors = [];
      let date = null;
      if (!isValidDate(rawDate)) errors.push("Gunakan tanggal yang valid dengan format YYYY-MM-DD.");
      else date = rawDate;
      let kind = null;
      if (rawKind !== "expense" && rawKind !== "income") errors.push("Isi kolom jenis dengan expense (pengeluaran) atau income (pemasukan).");
      else kind = rawKind;
      const amountRaw = get("amount");
      // XLSX numeric cells arrive as plain number strings; reuse the same strict integer parser.
      const amount = parseAmount(rawAmount === "" ? amountRaw : rawAmount);
      if (amount === null) errors.push("Isi nominal dengan bilangan bulat lebih dari 0.");
      const note = String(rawNote ?? "").trim();
      if (note.length > 500) errors.push("Catatan maksimal 500 karakter.");
      const tagList = parseTags(rawTags);

      let accountId = null;
      let accountName = null;
      if (!rawAccount) {
        if (defaultAccount) { accountId = defaultAccount.id; accountName = defaultAccount.name; }
        else errors.push("Dompet bawaan tidak ditemukan.");
      } else {
        const exact = activeAccounts.find((a) => a.name.toLowerCase() === rawAccount.toLowerCase());
        if (!exact) {
          const archived = accounts.find((a) => a.archived && a.name.toLowerCase() === rawAccount.toLowerCase());
          errors.push(archived ? "Dompet '" + rawAccount + "' diarsipkan." : "Dompet '" + rawAccount + "' tidak ditemukan.");
        } else { accountId = exact.id; accountName = exact.name; }
      }

      let categoryId = null;
      let categoryName = null;
      if (!rawCategory) {
        if (kind) {
          const sysKey = kind === "expense" ? "other_expense" : "other_income";
          const cat = activeCats.find((x) => x.system_key === sysKey && x.kind === kind) || activeCats.find((x) => x.kind === kind);
          if (cat) { categoryId = cat.id; categoryName = cat.name; }
          else errors.push("Kategori bawaan untuk jenis ini tidak ditemukan.");
        }
      } else {
        const named = activeCats.filter((x) => x.name.toLowerCase() === rawCategory.toLowerCase());
        const match = kind ? named.find((x) => x.kind === kind) : named[0];
        if (match) { categoryId = match.id; categoryName = match.name; }
        else {
          const archived = categories.find((x) => x.archived && x.name.toLowerCase() === rawCategory.toLowerCase());
          const anyKind = categories.find((x) => x.name.toLowerCase() === rawCategory.toLowerCase());
          if (archived) errors.push("Kategori '" + rawCategory + "' diarsipkan.");
          else if (anyKind && kind) errors.push("Kategori “" + rawCategory + "” tidak cocok untuk " + (kind === "expense" ? "pengeluaran" : "pemasukan") + ".");
          else errors.push("Kategori '" + rawCategory + "' tidak ditemukan.");
        }
      }
      const valid = errors.length === 0;
      return {
        row: rowNumber, date, kind, amount, account: rawAccount, category: rawCategory, note,
        tags: tagList, tags_text: tagList.join("|"),
        account_id: accountId, account_name: accountName, category_id: categoryId, category_name: categoryName,
        valid, error: valid ? null : errors.join(" "), errors,
      };
    });

    const validCount = rows.filter((r) => r.valid).length;
    sendJson(c.res, 200, {
      rows,
      summary: { total: rows.length, valid: validCount, invalid: rows.length - validCount },
      accounts,
      categories,
    });
  });

  // ---- Receipt scan (optional BYOK vision) ----
  router.add("POST", "/api/scan/receipt", async (/** @type {any} */ c) => {
    requireWriter(c);
    const apiKey = String(process.env.AI_API_KEY || "").trim();
    if (!apiKey) {
      return sendJson(c.res, 503, { error: "Scan struk butuh kunci AI di server (AI_API_KEY).", code: "ai_not_configured" });
    }
    app.limiter.consume("scan-receipt:" + c.ident.user.id, 10, 10 * 60 * 1000);
    const ct = String(c.req.headers["content-type"] || "");
    if (!ct.toLowerCase().startsWith("multipart/form-data")) throw badRequest("Unggah foto sebagai multipart/form-data.", "file");
    const rawBody = await readBody(c.req, MAX_SCAN_BYTES + 256 * 1024);
    const { files } = parseMultipart(rawBody, ct);
    const file = files.file || Object.values(files)[0];
    if (!file) throw badRequest("Foto struk wajib diunggah.", "file");
    if (file.data.length === 0) throw badRequest("Berkas kosong.", "file");
    if (file.data.length > MAX_SCAN_BYTES) throw new ApiError(413, "too_large", "Foto struk maksimal 8 MB.");
    const mime = imageMime(file.data);
    if (!mime) throw new ApiError(415, "unsupported_type", "Format harus JPEG, PNG, atau WebP.");

    const baseUrl = String(process.env.AI_BASE_URL || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
    const model = String(process.env.AI_VISION_MODEL || "gpt-4o-mini").trim() || "gpt-4o-mini";
    const prompt = [
      "Kamu membaca foto struk atau bukti pembayaran.",
      "Balas HANYA dengan satu objek JSON valid tanpa penjelasan, dengan bentuk:",
      '{"total": <bilangan bulat rupiah tanpa titik>, "merchant": "<nama toko/merchant>", "date": "<YYYY-MM-DD atau null>", "category_guess": "<nama kategori pengeluaran singkat>", "note": "<ringkasan singkat barang>"}',
      "total adalah jumlah akhir yang dibayar dalam rupiah. Jika tanggal tidak terbaca, isi null.",
    ].join(" ");
    const dataUrl = "data:" + mime + ";base64," + file.data.toString("base64");
    let upstream;
    try {
      const res = await fetch(baseUrl + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: "system", content: "Kamu asisten pembaca struk yang hanya mengeluarkan JSON valid." },
            { role: "user", content: [ { type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } } ] },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error("upstream status " + res.status);
      upstream = await res.json();
    } catch {
      throw new ApiError(502, "scan_failed", "Struk tidak terbaca. Coba pindai ulang.");
    }
    let content = upstream && upstream.choices && upstream.choices[0] && upstream.choices[0].message ? upstream.choices[0].message.content : null;
    if (Array.isArray(content)) content = content.map((/** @type {any} */ x) => (x && typeof x.text === "string" ? x.text : "")).join("");
    if (typeof content !== "string" || !content.trim()) throw new ApiError(502, "scan_failed", "Struk tidak terbaca. Coba pindai ulang.");
    const parsed = extractModelJson(content);
    const total = parsed && typeof parsed === "object" ? toRupiah(parsed.total) : null;
    if (!parsed || typeof parsed !== "object" || total === null || total <= 0) throw new ApiError(502, "scan_failed", "Struk tidak terbaca. Coba pindai ulang.");
    const merchant = String(parsed.merchant ?? "").trim().slice(0, 120);
    const rawDate = typeof parsed.date === "string" ? parsed.date.trim() : "";
    const date = isValidDate(rawDate) ? rawDate : null;
    const category = String(parsed.category_guess ?? "").trim().slice(0, 60);
    const note = String(parsed.note ?? "").trim().slice(0, 500);
    sendJson(c.res, 200, { ok: true, total, merchant, date, category, note, raw_model: content.slice(0, 4000), model });
  });
}
