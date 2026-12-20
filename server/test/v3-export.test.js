// Export module + full-backup tests (GET /api/export.csv, /api/export.xlsx?module=, /api/export/all.xlsx).
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { COLUMNS } from "../src/export/rows.js";
import { EXPORT_MODULES, ALL_MODULE_ORDER, MODULE_META, TX_MODULE_COLUMNS, buildModule } from "../src/export/modules.js";
import { insertRow, nowIso } from "../src/db/store.js";
import { uuidv7 } from "../src/domain/uuid.js";

let srv;

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-export-"));
  const web = path.join(dir, "web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<html>ok</html>");
  const cfg = loadConfig({
    DATA_DIR: dir, PORT: "0", BASE_PATH: "", RATES_ENABLED: "0", WEB_BUILD_DIR: web,
    LOG_LEVEL: "error", TZ: "Asia/Makassar",
  });
  const inst = createApp(cfg, { log: createLogger("error", () => {}), jobs: false });
  const port = await inst.listen();
  const base = "http://127.0.0.1:" + port;

  async function raw(method, p, opts = {}) {
    const { cookie, body, ledger, headers = {} } = opts;
    const h = { Accept: "application/json", ...headers };
    if (cookie) h.Cookie = cookie;
    if (ledger) h["X-Ledger-Id"] = ledger;
    let payload;
    if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    else if (method === "POST" || method === "PUT" || method === "PATCH") { h["Content-Type"] = "application/json"; payload = "{}"; }
    const r = await fetch(base + p, { method, headers: h, body: payload });
    const ct = r.headers.get("content-type") || "";
    const out = ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, body: out, headers: r.headers, text: Buffer.isBuffer(out) ? out.toString("utf8") : "" };
  }

  let seq = 0;
  async function register(prefix, name) {
    seq++;
    const email = prefix + "-" + seq + "-" + Math.random().toString(16).slice(2, 8) + "@example.com";
    const r = await raw("POST", "/api/auth/register", { body: { email, password: "password123", name } });
    assert.equal(r.status, 201, "register failed: " + JSON.stringify(r.body));
    const setCookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
    const cookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
    const me = await raw("GET", "/api/me", { cookie });
    assert.equal(me.status, 200, "me failed: " + JSON.stringify(me.body));
    return { cookie, userId: r.body.user.id, email, name, personal: me.body.active_space_id, today: me.body.today };
  }

  function client(user) {
    return {
      get: (p, opts = {}) => raw("GET", p, { cookie: user.cookie, ...opts }),
      post: (p, body, opts = {}) => raw("POST", p, { cookie: user.cookie, body, ...opts }),
      patch: (p, body, opts = {}) => raw("PATCH", p, { cookie: user.cookie, body, ...opts }),
      del: (p, opts = {}) => raw("DELETE", p, { cookie: user.cookie, ...opts }),
    };
  }

  return {
    ...inst, dir, base, raw, register, client,
    async close() { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

before(async () => { srv = await startServer(); });
after(async () => { if (srv) await srv.close(); });

function shiftDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function shiftMonths(dateStr, months) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
function elapsedMonths(from, to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let m = (ty - fy) * 12 + (tm - fm);
  if (td < fd) m -= 1;
  return Math.max(0, m);
}

async function makeCouple(owner, joiner, name = "Ruang Ekspor") {
  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "couple", name } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.space.id;
  const inv = await srv.raw("POST", "/api/spaces/" + id + "/invites", { cookie: owner.cookie, body: { role: "member" } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const join = await srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: inv.body.code } });
  assert.equal(join.status, 200, JSON.stringify(join.body));
  const meA = await srv.raw("GET", "/api/me", { cookie: owner.cookie, ledger: id });
  const meB = await srv.raw("GET", "/api/me", { cookie: joiner.cookie, ledger: id });
  return { id, ownerMember: meA.body.member, joinerMember: meB.body.member };
}

async function pushOp(user, ledgerId, entity, id, data, baseVersion = 0) {
  const r = await srv.raw("POST", "/api/sync/push", {
    cookie: user.cookie, ledger: ledgerId,
    body: { client_id: "test", ops: [{ op_id: randomUUID(), entity, id, op: "upsert", base_version: baseVersion, data }] },
  });
  assert.equal(r.status, 200, "push failed: " + JSON.stringify(r.body));
  assert.equal(r.body.results[0].status, "applied", "push rejected: " + JSON.stringify(r.body.results[0]));
  return r.body.results[0].row;
}

async function refs(user, ledgerId) {
  const a = await srv.raw("GET", "/api/accounts?limit=500", { cookie: user.cookie, ledger: ledgerId });
  const c = await srv.raw("GET", "/api/categories?limit=500", { cookie: user.cookie, ledger: ledgerId });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return { accounts: a.body.items, categories: c.body.items };
}

function csvLines(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n$/, "").split("\r\n");
}
function xlsxSheet(wb, name) {
  const ws = wb.getWorksheet(name);
  assert.ok(ws, "sheet missing: " + name);
  const rows = [];
  for (let r = 1; r <= ws.rowCount; r++) {
    const row = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      let v = ws.getRow(r).getCell(c).value;
      if (v && typeof v === "object" && "result" in v) v = v.result;
      row.push(v);
    }
    rows.push(row);
  }
  return rows;
}
function table(rows) {
  const header = rows[0];
  const items = rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
  return { header, items };
}
function workbookText(wb) {
  const parts = [];
  wb.eachSheet((ws) => {
    for (let r = 1; r <= ws.rowCount; r++) {
      for (let c = 1; c <= ws.columnCount; c++) {
        const v = ws.getRow(r).getCell(c).value;
        if (v === null || v === undefined) continue;
        parts.push(typeof v === "object" ? JSON.stringify(v) : String(v));
      }
    }
  });
  return parts.join("\n");
}

test("default export tetap transactions approved-only; module transactions menyertakan pending/rejected", async () => {
  const a = await srv.register("exp-a", "Anggota A");
  const b = await srv.register("exp-b", "Anggota B");
  const ca = srv.client(a), cb = srv.client(b);
  const couple = await makeCouple(a, b, "Ruang Default");
  const { accounts, categories } = await refs(a, couple.id);
  const acc = accounts.find((x) => x.kind === "cash") || accounts[0];
  const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);

  const d1 = shiftDays(a.today, -30);
  const d2 = shiftDays(a.today, -10);
  const d3 = a.today;
  const tx1 = await pushOp(a, couple.id, "transactions", randomUUID(), { kind: "expense", date: d1, account_id: acc.id, category_id: cat.id, amount: 11111, note: "APPROVED-D1" });
  await pushOp(a, couple.id, "transactions", randomUUID(), { kind: "expense", date: d2, account_id: acc.id, category_id: cat.id, amount: 22222, note: "APPROVED-D2" });
  const txP = await pushOp(b, couple.id, "transactions", randomUUID(), { kind: "expense", date: d2, account_id: acc.id, category_id: cat.id, amount: 33333, note: "PENDING-D2" });
  const txR = await pushOp(b, couple.id, "transactions", randomUUID(), { kind: "expense", date: d3, account_id: acc.id, category_id: cat.id, amount: 44444, note: "REJECTED-D3" });
  assert.ok(tx1 && txP && txR);
  srv.db.prepare("UPDATE transactions SET approval_status = 'pending' WHERE id = ?").run(txP.id);
  srv.db.prepare("UPDATE transactions SET approval_status = 'rejected', rejection_reason = 'tidak perlu' WHERE id = ?").run(txR.id);

  // Default CSV: legacy columns, approved only.
  const def = await ca.get("/api/export.csv", { ledger: couple.id });
  assert.equal(def.status, 200);
  assert.equal(def.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(def.text.charCodeAt(0), 0xFEFF, "CSV should start with UTF-8 BOM");
  const lines = csvLines(def.text);
  assert.equal(lines[0], COLUMNS.join(","), "default header must stay unchanged");
  assert.equal(lines.length, 3, "header + 2 approved transactions");
  assert.ok(def.text.includes("APPROVED-D1") && def.text.includes("APPROVED-D2"));
  assert.ok(!def.text.includes("PENDING-D2") && !def.text.includes("REJECTED-D3"));

  // Legacy date filters still work.
  const filtered = await ca.get("/api/export.csv?from=" + d1 + "&to=" + d1, { ledger: couple.id });
  assert.equal(filtered.status, 200);
  const fLines = csvLines(filtered.text);
  assert.equal(fLines.length, 2);
  assert.ok(fLines[1].includes("APPROVED-D1"));

  // Module transactions: all non-deleted rows + approval status column.
  const mod = await ca.get("/api/export.csv?module=transactions", { ledger: couple.id });
  assert.equal(mod.status, 200);
  const mLines = csvLines(mod.text);
  assert.equal(mLines[0], TX_MODULE_COLUMNS.join(","));
  assert.equal(TX_MODULE_COLUMNS[TX_MODULE_COLUMNS.length - 1], "persetujuan");
  assert.equal(mLines.length, 5, "header + 4 transactions (approved, pending, rejected)");
  for (const note of ["APPROVED-D1", "APPROVED-D2", "PENDING-D2", "REJECTED-D3"]) assert.ok(mod.text.includes(note), "missing " + note);
  const statusOf = (note) => {
    const line = mLines.find((l) => l.includes(note));
    assert.ok(line, "row for " + note);
    const cols = line.split(",");
    return cols[cols.length - 1];
  };
  assert.equal(statusOf("PENDING-D2"), "menunggu");
  assert.equal(statusOf("REJECTED-D3"), "ditolak");
  assert.equal(statusOf("APPROVED-D1"), "disetujui");

  // Module transactions honours date filters too.
  const modFiltered = await ca.get("/api/export.csv?module=transactions&from=" + d1 + "&to=" + d2, { ledger: couple.id });
  assert.equal(modFiltered.status, 200);
  const mfLines = csvLines(modFiltered.text);
  assert.equal(mfLines.length, 4, "header + d1 + two d2 rows");
  assert.ok(!modFiltered.text.includes("REJECTED-D3"));

  // Unknown module -> 400.
  const bad = await ca.get("/api/export.csv?module=bogus", { ledger: couple.id });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, "bad_request");

  // Legacy XLSX stays the five-sheet workbook.
  const legacy = await ca.get("/api/export.xlsx", { ledger: couple.id });
  assert.equal(legacy.status, 200);
  const wbLegacy = new ExcelJS.Workbook();
  await wbLegacy.xlsx.load(legacy.body);
  assert.deepEqual(wbLegacy.worksheets.map((w) => w.name), ["Transaksi", "Ringkasan", "Kategori", "Akun", "Anggaran"]);
  const legacyTx = table(xlsxSheet(wbLegacy, "Transaksi"));
  assert.deepEqual(legacyTx.header, COLUMNS);
  assert.equal(legacyTx.items.length, 2);

  // Module XLSX: one sheet named after the module; transactions include status.
  const modXlsx = await ca.get("/api/export.xlsx?module=transactions", { ledger: couple.id });
  assert.equal(modXlsx.status, 200);
  const wbMod = new ExcelJS.Workbook();
  await wbMod.xlsx.load(modXlsx.body);
  assert.deepEqual(wbMod.worksheets.map((w) => w.name), ["Transaksi"]);
  const mt = table(xlsxSheet(wbMod, "Transaksi"));
  assert.deepEqual(mt.header, TX_MODULE_COLUMNS);
  assert.equal(mt.items.length, 4);

  const akunXlsx = await ca.get("/api/export.xlsx?module=akun", { ledger: couple.id });
  assert.equal(akunXlsx.status, 400, "module names are allowlisted slugs, not sheet names");
  const akunMod = await ca.get("/api/export.xlsx?module=accounts", { ledger: couple.id });
  assert.equal(akunMod.status, 200);
  const wbAkun = new ExcelJS.Workbook();
  await wbAkun.xlsx.load(akunMod.body);
  assert.deepEqual(wbAkun.worksheets.map((w) => w.name), ["Akun"]);
});

test("setiap modul CSV mengembalikan 200 dengan header yang benar", async () => {
  const u = await srv.register("exp-mod", "Modul");
  const me = await srv.raw("GET", "/api/me", { cookie: u.cookie });
  const ctx = { ledgerId: u.personal, memberId: me.body.member.id, userId: u.userId, today: u.today, ledger: { id: u.personal, mode: "single" } };
  for (const mod of EXPORT_MODULES) {
    const r = await srv.raw("GET", "/api/export.csv?module=" + mod, { cookie: u.cookie, ledger: u.personal });
    assert.equal(r.status, 200, mod + " failed: " + r.status);
    assert.ok((r.headers.get("content-type") || "").startsWith("text/csv"), mod + " content-type");
    assert.equal(r.text.charCodeAt(0), 0xFEFF, mod + " BOM");
    const lines = csvLines(r.text);
    const expected = buildModule(srv.db, ctx, mod).columns;
    assert.deepEqual(lines[0].split(","), expected, mod + " header");
    assert.ok(lines.length >= 1);
  }
  // Settings module has default seeded settings on a fresh personal space.
  const settings = await srv.raw("GET", "/api/export.csv?module=settings", { cookie: u.cookie, ledger: u.personal });
  assert.ok(settings.text.includes("timezone"));
  assert.ok(settings.text.includes("Asia/Makassar"));
});

test("all.xlsx lengkap: visibilitas, nilai terhitung, tanpa rahasia, dan isolasi ruang", async () => {
  const a = await srv.register("exp-full-a", "Ani Uji");
  const b = await srv.register("exp-full-b", "Budi Uji");
  const ca = srv.client(a), cb = srv.client(b);
  const couple = await makeCouple(a, b, "Ruang Lengkap");
  const { accounts, categories } = await refs(a, couple.id);
  const acc = accounts.find((x) => x.kind === "cash") || accounts[0];
  const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);

  // Tag + transactions (approved by both members, plus pending & rejected).
  const tag = await pushOp(a, couple.id, "tags", randomUUID(), { name: "Liburan", colour: "cat-4" });
  const txA = await pushOp(a, couple.id, "transactions", randomUUID(), { kind: "expense", date: a.today, account_id: acc.id, category_id: cat.id, amount: 25000, note: "TX-APPROVED-A", tag_ids: [tag.id] });
  await pushOp(b, couple.id, "transactions", randomUUID(), { kind: "expense", date: shiftDays(a.today, -1), account_id: acc.id, category_id: cat.id, amount: 15000, note: "TX-B-APPROVED" });
  const txP = await pushOp(a, couple.id, "transactions", randomUUID(), { kind: "expense", date: shiftDays(a.today, -2), account_id: acc.id, category_id: cat.id, amount: 35000, note: "TX-PENDING-A" });
  const txR = await pushOp(a, couple.id, "transactions", randomUUID(), { kind: "expense", date: shiftDays(a.today, -3), account_id: acc.id, category_id: cat.id, amount: 45000, note: "TX-REJECTED-A" });
  srv.db.prepare("UPDATE transactions SET approval_status = 'pending' WHERE id = ?").run(txP.id);
  srv.db.prepare("UPDATE transactions SET approval_status = 'rejected', rejection_reason = 'duplikat' WHERE id = ?").run(txR.id);
  assert.ok(txA);

  // Budget template via sync push.
  await pushOp(a, couple.id, "budgets", "bud:" + cat.id + ":*", { category_id: cat.id, month: "*", amount: 1500000, carry_over: false, start_month: a.today.slice(0, 7) });

  // Couple journal / info / schedule / simulations.
  const post = async (user, p, body) => {
    const r = await srv.raw("POST", p, { cookie: user.cookie, ledger: couple.id, body });
    assert.equal(r.status, 201, p + " failed: " + JSON.stringify(r.body));
    return r.body.item;
  };
  await post(a, "/api/journal", { title: "Jurnal Shared", body: "Untuk berdua", visibility: "shared" });
  await post(a, "/api/journal", { title: "Jurnal A Privat", body: "Hanya A", visibility: "private" });
  await post(b, "/api/journal", { title: "Jurnal B Privat", body: "Hanya B", visibility: "private" });
  await post(a, "/api/info", { title: "Info Shared", category: "rumah", content: "WiFi", contact: "0812", visibility: "shared" });
  await post(a, "/api/info", { title: "Info A Privat", content: "Rahasia A", visibility: "private" });
  await post(b, "/api/info", { title: "Info B Privat", content: "Rahasia B", visibility: "private" });
  await post(a, "/api/schedule", { title: "Jadwal A", date: a.today, start_time: "09:00", end_time: "10:00", member_id: couple.ownerMember.id, estimated_amount: 50000, note: "bawa dokumen" });
  await post(a, "/api/simulations", { title: "Simulasi Beli vs Sewa", months: 12, option_a_label: "Beli", option_a_upfront: 100000000, option_a_monthly: 1000000, option_b_label: "Sewa", option_b_upfront: 5000000, option_b_monthly: 3000000 });

  // Fixed asset with straight-line depreciation and 50% ownership share.
  const purchaseDate = shiftMonths(a.today, -6);
  const assetRes = await ca.post("/api/assets", { name: "Motor Uji", category: "kendaraan", icon: "bike", colour: "cat-2", purchase_value: 12000000, purchase_date: purchaseDate, current_value: null, depreciation_method: "straight_line", useful_life_months: 12, ownership_share: 50, note: "aset uji" }, { ledger: couple.id });
  assert.equal(assetRes.status, 201, JSON.stringify(assetRes.body));
  const assetMonths = elapsedMonths(purchaseDate, a.today);
  const assetExpected = Math.max(0, Math.round(12000000 * (1 - Math.min(1, assetMonths / 12))));
  const assetFamily = Math.round(assetExpected * 50 / 100);

  // Investment + dividend trade + DCA plan.
  const invRes = await ca.post("/api/investments", { type: "stock", symbol: "BBCA", name: "Bank Central Asia", quantity: 10, avg_cost: 9000, buy_date: shiftDays(a.today, -20), current_price: 9500, note: "saham uji" }, { ledger: couple.id });
  assert.equal(invRes.status, 201, JSON.stringify(invRes.body));
  const inv = invRes.body.investment;
  const divRes = await ca.post("/api/investments/" + inv.id + "/trades", { kind: "dividend", date: a.today, amount: 5000, note: "dividen" }, { ledger: couple.id });
  assert.equal(divRes.status, 201, JSON.stringify(divRes.body));
  const dcaRes = await ca.post("/api/dca", { investment_id: inv.id, name: "DCA BBCA", amount: 1000000, frequency: "monthly", day_of_month: 5, active: true, note: "rutin" }, { ledger: couple.id });
  assert.equal(dcaRes.status, 201, JSON.stringify(dcaRes.body));

  // Secret settings and secret ledger/user columns (must never appear in any export).
  const insertSetting = srv.db.prepare("INSERT INTO settings (id, ledger_id, member_id, key, value, version, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const secrets = [
    ["L:api_secret", "api_secret", '"SECRET-SETTING-VALUE"'],
    ["L:pin_hash", "pin_hash", '"PIN-HASH-VALUE"'],
    ["L:auth_token", "auth_token", '"TOKEN-SECRET-VALUE"'],
    ["L:access_pin", "access_pin", '"1234"'],
    ["L:user_password_hash", "user_password_hash", '"PASSWORD-HASH-VALUE"'],
  ];
  for (const [id, key, value] of secrets) insertSetting.run(id, couple.id, null, key, value, 1, nowIso(), couple.ownerMember.id, nowIso(), couple.ownerMember.id);
  insertSetting.run("L:custom_public", couple.id, null, "custom_public", '"Boleh Diekspor"', 1, nowIso(), couple.ownerMember.id, nowIso(), couple.ownerMember.id);
  srv.db.prepare("UPDATE ledgers SET org_pin_hash = ? WHERE id = ?").run("ORG-PIN-HASH-VALUE", couple.id);

  // Rates: global auto + couple manual + personal manual (personal must stay isolated).
  const rateStmt = srv.db.prepare("INSERT OR REPLACE INTO currency_rates (ledger_id, date, code, rate, source, fetched_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const rateDate = shiftDays(a.today, -1);
  rateStmt.run("*", rateDate, "USD", 16000, "auto", nowIso(), null);
  rateStmt.run("*", rateDate, "EUR", 17000, "auto", nowIso(), null);
  rateStmt.run(couple.id, rateDate, "USD", 15500, "manual", nowIso(), couple.ownerMember.id);
  rateStmt.run(a.personal, rateDate, "USD", 14777, "manual", nowIso(), null);

  // Personal space data (must not leak into the couple export).
  const pRefs = await refs(a, a.personal);
  const pAcc = pRefs.accounts[0];
  const pCat = pRefs.categories.find((x) => x.kind === "expense" && !x.parent_id);
  await pushOp(a, a.personal, "transactions", randomUUID(), { kind: "expense", date: a.today, account_id: pAcc.id, category_id: pCat.id, amount: 77777, note: "TX-PERSONAL-ONLY" });

  // ---- Full backup as member A ----
  const allRes = await ca.get("/api/export/all.xlsx", { ledger: couple.id });
  assert.equal(allRes.status, 200, JSON.stringify(allRes.body));
  assert.ok((allRes.headers.get("content-type") || "").includes("spreadsheetml"));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(allRes.body);
  const expectedSheets = ALL_MODULE_ORDER.map((m) => MODULE_META[m].sheet);
  assert.deepEqual(expectedSheets, ["Transaksi", "Akun", "Kategori", "Anggaran", "Tag", "Anggota", "Aset", "Investasi", "TransaksiInvestasi", "DCA", "Jadwal", "Jurnal", "Info", "Simulasi", "Pengaturan"]);
  assert.deepEqual(wb.worksheets.map((w) => w.name), expectedSheets);

  // Transaksi: all approval states, approval column, member names, tags, no personal row.
  const tr = table(xlsxSheet(wb, "Transaksi"));
  assert.deepEqual(tr.header, TX_MODULE_COLUMNS);
  const byNote = new Map(tr.items.map((r) => [r.catatan, r]));
  for (const note of ["TX-APPROVED-A", "TX-B-APPROVED", "TX-PENDING-A", "TX-REJECTED-A"]) assert.ok(byNote.has(note), "missing tx " + note);
  assert.ok(!byNote.has("TX-PERSONAL-ONLY"), "personal-space transaction leaked");
  assert.equal(byNote.get("TX-APPROVED-A").persetujuan, "disetujui");
  assert.equal(byNote.get("TX-PENDING-A").persetujuan, "menunggu");
  assert.equal(byNote.get("TX-REJECTED-A").persetujuan, "ditolak");
  assert.equal(byNote.get("TX-APPROVED-A").oleh, "Ani Uji");
  assert.equal(byNote.get("TX-B-APPROVED").oleh, "Budi Uji");
  assert.equal(byNote.get("TX-APPROVED-A").tag, "Liburan");
  assert.equal(byNote.get("TX-APPROVED-A").nominal, -25000);

  const akun = table(xlsxSheet(wb, "Akun"));
  assert.ok(akun.header.includes("saldo_awal"));
  assert.ok(akun.items.some((r) => r.nama === acc.name));

  const kategori = table(xlsxSheet(wb, "Kategori"));
  assert.ok(kategori.items.some((r) => r.nama === cat.name));
  assert.ok(kategori.items.length > 10, "seeded categories exported");

  const anggaran = table(xlsxSheet(wb, "Anggaran"));
  assert.ok(anggaran.items.some((r) => r.kategori_id === cat.id && r.nominal === 1500000));

  const tagRows = table(xlsxSheet(wb, "Tag"));
  assert.ok(tagRows.items.some((r) => r.nama === "Liburan" && r.warna === "cat-4"));

  const anggota = table(xlsxSheet(wb, "Anggota"));
  const rowA = anggota.items.find((r) => r.nama === "Ani Uji");
  const rowB = anggota.items.find((r) => r.nama === "Budi Uji");
  assert.ok(rowA && rowB);
  assert.equal(rowA.email, a.email, "own email is exported for the current user");
  assert.equal(rowB.email, "", "another member's email is never exported");
  assert.equal(rowB.peran, "member");
  assert.equal(rowA.peran, "owner");

  const aset = table(xlsxSheet(wb, "Aset"));
  const motor = aset.items.find((r) => r.nama === "Motor Uji");
  assert.ok(motor, "asset row missing");
  assert.equal(motor.harga_beli, 12000000);
  assert.equal(motor.nilai, assetExpected);
  assert.equal(motor.nilai_keluarga, assetFamily);

  const investasi = table(xlsxSheet(wb, "Investasi"));
  const saham = investasi.items.find((r) => r.simbol === "BBCA");
  assert.ok(saham, "investment row missing");
  assert.equal(saham.nilai_pasar, 95000);
  assert.equal(saham.biaya_perolehan, 90000);
  assert.equal(saham.keuntungan_belum_terealisasi, 5000);
  assert.equal(saham.jumlah_transaksi, 2);

  const trades = table(xlsxSheet(wb, "TransaksiInvestasi"));
  assert.equal(trades.items.length, 2, "initial buy + dividend");
  assert.ok(trades.items.some((r) => r.jenis === "dividend" && r.nominal === 5000));

  const dca = table(xlsxSheet(wb, "DCA"));
  assert.ok(dca.items.some((r) => r.nama === "DCA BBCA" && r.nominal === 1000000 && r.frekuensi === "monthly"));

  const jadwal = table(xlsxSheet(wb, "Jadwal"));
  assert.ok(jadwal.items.some((r) => r.judul === "Jadwal A" && r.anggota === "Ani Uji" && r.perkiraan_nominal === 50000));

  // Journal / info visibility: shared + own private; another member's private is absent.
  const jurnal = table(xlsxSheet(wb, "Jurnal"));
  const jTitles = jurnal.items.map((r) => r.judul);
  assert.ok(jTitles.includes("Jurnal Shared") && jTitles.includes("Jurnal A Privat"));
  assert.ok(!jTitles.includes("Jurnal B Privat"), "member B private journal leaked to A");
  const info = table(xlsxSheet(wb, "Info"));
  const iTitles = info.items.map((r) => r.judul);
  assert.ok(iTitles.includes("Info Shared") && iTitles.includes("Info A Privat"));
  assert.ok(!iTitles.includes("Info B Privat"), "member B private info leaked to A");

  const simulasi = table(xlsxSheet(wb, "Simulasi"));
  assert.ok(simulasi.items.some((r) => r.judul === "Simulasi Beli vs Sewa" && r.bulan === 12 && r.upfront_a === 100000000));

  const pengaturan = table(xlsxSheet(wb, "Pengaturan"));
  const sKeys = pengaturan.items.map((r) => r.kunci);
  assert.ok(sKeys.includes("timezone"));
  assert.equal(pengaturan.items.find((r) => r.kunci === "timezone").nilai, "Asia/Makassar");
  assert.equal(pengaturan.items.find((r) => r.kunci === "custom_public").nilai, "Boleh Diekspor");
  for (const forbidden of ["api_secret", "pin_hash", "auth_token", "access_pin", "user_password_hash"]) {
    assert.ok(!sKeys.includes(forbidden), "secret setting key exported: " + forbidden);
  }

  // No secret value anywhere in the workbook, and no other member's email.
  const text = workbookText(wb);
  for (const secret of ["ORG-PIN-HASH-VALUE", "SECRET-SETTING-VALUE", "PIN-HASH-VALUE", "TOKEN-SECRET-VALUE", "PASSWORD-HASH-VALUE", "TX-PERSONAL-ONLY"]) {
    assert.ok(!text.includes(secret), "secret leaked into all.xlsx: " + secret);
  }
  assert.ok(!text.includes(b.email), "member B email leaked to A's workbook");
  assert.ok(!text.includes("14777"), "personal-space manual rate leaked");

  // ---- Member B sees B's private entries, never A's ----
  const allB = await cb.get("/api/export/all.xlsx", { ledger: couple.id });
  assert.equal(allB.status, 200);
  const wbB = new ExcelJS.Workbook();
  await wbB.xlsx.load(allB.body);
  const jB = table(xlsxSheet(wbB, "Jurnal"));
  const jBTitles = jB.items.map((r) => r.judul);
  assert.ok(jBTitles.includes("Jurnal Shared") && jBTitles.includes("Jurnal B Privat"));
  assert.ok(!jBTitles.includes("Jurnal A Privat"), "member A private journal leaked to B");
  const iB = table(xlsxSheet(wbB, "Info"));
  const iBTitles = iB.items.map((r) => r.judul);
  assert.ok(iBTitles.includes("Info Shared") && iBTitles.includes("Info B Privat"));
  assert.ok(!iBTitles.includes("Info A Privat"), "member A private info leaked to B");
  const anggotaB = table(xlsxSheet(wbB, "Anggota"));
  assert.equal(anggotaB.items.find((r) => r.nama === "Budi Uji").email, b.email);
  assert.equal(anggotaB.items.find((r) => r.nama === "Ani Uji").email, "");

  // ---- Module CSVs: journal/info visibility, members PII, rates isolation ----
  const jCsvA = await ca.get("/api/export.csv?module=journal", { ledger: couple.id });
  assert.equal(jCsvA.status, 200);
  assert.ok(jCsvA.text.includes("Jurnal Shared") && jCsvA.text.includes("Jurnal A Privat"));
  assert.ok(!jCsvA.text.includes("Jurnal B Privat"));
  const iCsvA = await ca.get("/api/export.csv?module=info", { ledger: couple.id });
  assert.equal(iCsvA.status, 200);
  assert.ok(iCsvA.text.includes("Info A Privat"));
  assert.ok(!iCsvA.text.includes("Info B Privat"));

  const mCsvA = await ca.get("/api/export.csv?module=members", { ledger: couple.id });
  assert.equal(mCsvA.status, 200);
  assert.ok(mCsvA.text.includes(a.email));
  assert.ok(!mCsvA.text.includes(b.email), "other member email in members CSV");

  const ratesCsv = await ca.get("/api/export.csv?module=rates", { ledger: couple.id });
  assert.equal(ratesCsv.status, 200);
  const rLines = csvLines(ratesCsv.text);
  const usdLine = rLines.find((l) => l.startsWith(rateDate + ",USD,"));
  assert.ok(usdLine, "USD rate row missing");
  assert.equal(usdLine.split(",")[2], "15500", "manual couple rate wins over global auto rate");
  assert.ok(!usdLine.includes("16000") && !ratesCsv.text.includes("14777"), "other space rate leaked");
  assert.ok(rLines.some((l) => l.startsWith(rateDate + ",EUR,17000,auto")), "global auto rate not visible");

  // Cross-space isolation in the default export too.
  const personalCsv = await ca.get("/api/export.csv", { ledger: a.personal });
  assert.equal(personalCsv.status, 200);
  assert.ok(personalCsv.text.includes("TX-PERSONAL-ONLY"));
  assert.ok(!personalCsv.text.includes("TX-APPROVED-A"), "couple transaction leaked into personal export");
});
