// Self-contained integration tests for v3 feature routes (server/test/v3-features.test.js).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";

let srv;

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-features-"));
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
    const { cookie, body, ledger, headers = {}, form } = opts;
    const h = { Accept: "application/json", ...headers };
    if (cookie) h.Cookie = cookie;
    if (ledger) h["X-Ledger-Id"] = ledger;
    let payload;
    if (form) { h["Content-Type"] = form.type; payload = form.body; }
    else if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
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
      put: (p, body, opts = {}) => raw("PUT", p, { cookie: user.cookie, body, ...opts }),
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

// ---------- helpers ----------
function shiftMonths(dateStr, months) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(d, last));
  return dt.toISOString().slice(0, 10);
}
function shiftDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function elapsedMonths(from, to) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let m = (ty - fy) * 12 + (tm - fm);
  if (td < fd) m -= 1;
  return Math.max(0, m);
}
function monthBounds(today) {
  const [y, m] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: today.slice(0, 8) + "01", to: today.slice(0, 8) + String(last).padStart(2, "0") };
}

async function makeCouple(owner, joiner, name = "Ruang Uji") {
  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "couple", name } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.space.id;
  const inv = await srv.raw("POST", "/api/spaces/" + id + "/invites", { cookie: owner.cookie, body: { role: "member" } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const join = await srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: inv.body.code } });
  assert.equal(join.status, 200, JSON.stringify(join.body));
  const meA = await srv.raw("GET", "/api/me", { cookie: owner.cookie, ledger: id });
  const meB = await srv.raw("GET", "/api/me", { cookie: joiner.cookie, ledger: id });
  assert.equal(meA.body.ledger.mode, "couple");
  assert.equal(meB.body.ledger.mode, "couple");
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

function multipart(filename, content, type = "text/csv") {
  const boundary = "----bd3test" + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + filename + "\"\r\nContent-Type: " + type + "\r\n\r\n",
  );
  const tail = Buffer.from("\r\n--" + boundary + "--\r\n");
  const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), "utf8");
  return { body: new Uint8Array(Buffer.concat([head, data, tail])), type: "multipart/form-data; boundary=" + boundary };
}

function fakeJpeg() {
  const b = Buffer.alloc(64, 7);
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b, 0);
  return b;
}

// ---------- tests ----------

test("couple review: threshold, seen and appreciate are idempotent", async () => {
  const a = await srv.register("cpl-a", "Anggota A");
  const b = await srv.register("cpl-b", "Anggota B");
  const ca = srv.client(a), cb = srv.client(b);
  const couple = await makeCouple(a, b);

  const patch = await srv.raw("PATCH", "/api/spaces/" + couple.id, { cookie: a.cookie, body: { review_threshold: 100000 } });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  const { accounts, categories } = await refs(b, couple.id);
  const acc = accounts.find((x) => x.kind === "cash");
  const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);
  assert.ok(acc && cat);

  const txBig = await pushOp(b, couple.id, "transactions", randomUUID(), {
    kind: "expense", date: a.today, account_id: acc.id, category_id: cat.id, amount: 150000, note: "Besar",
  });
  const txSmall = await pushOp(b, couple.id, "transactions", randomUUID(), {
    kind: "expense", date: a.today, account_id: acc.id, category_id: cat.id, amount: 50000, note: "Kecil",
  });
  assert.equal(txBig.approval_status, "approved");

  let review = await ca.get("/api/review", { ledger: couple.id });
  assert.equal(review.status, 200, JSON.stringify(review.body));
  assert.equal(review.body.threshold, 100000);
  assert.equal(review.body.items.length, 1);
  const item = review.body.items[0];
  assert.equal(item.id, txBig.id);
  assert.equal(item.member_id, couple.joinerMember.id);
  assert.equal(item.member_name, "Anggota B");
  assert.equal(item.category_name, cat.name);
  assert.equal(item.account_name, acc.name);
  assert.equal(item.seen, false);
  assert.equal(item.appreciated, false);
  assert.equal(item.base_amount, 150000);

  // Own transactions never show up in the review list.
  const ownReview = await cb.get("/api/review", { ledger: couple.id });
  assert.equal(ownReview.status, 200);
  assert.equal(ownReview.body.items.length, 0);

  // Small transaction does not meet the threshold.
  const smallReview = await cb.get("/api/review", { ledger: couple.id });
  assert.ok(!smallReview.body.items.some((x) => x.id === txSmall.id));

  const seen1 = await ca.post("/api/transactions/" + txBig.id + "/seen", undefined, { ledger: couple.id });
  assert.equal(seen1.status, 200, JSON.stringify(seen1.body));
  assert.equal(seen1.body.ok, true);
  assert.ok(seen1.body.row.seen_by.includes(couple.ownerMember.id));
  assert.equal(seen1.body.row.updated_by, couple.ownerMember.id);
  assert.ok(seen1.body.row.version > txBig.version);
  const seen2 = await ca.post("/api/transactions/" + txBig.id + "/seen", undefined, { ledger: couple.id });
  assert.equal(seen2.status, 200);
  assert.equal(seen2.body.row.version, seen1.body.row.version);
  assert.equal(seen2.body.row.seen_by.filter((x) => x === couple.ownerMember.id).length, 1);

  review = await ca.get("/api/review", { ledger: couple.id });
  assert.equal(review.body.items.length, 0);

  const app1 = await ca.post("/api/transactions/" + txBig.id + "/appreciate", undefined, { ledger: couple.id });
  assert.equal(app1.status, 200, JSON.stringify(app1.body));
  assert.ok(app1.body.row.appreciated_by.includes(couple.ownerMember.id));
  const app2 = await ca.post("/api/transactions/" + txBig.id + "/appreciate", undefined, { ledger: couple.id });
  assert.equal(app2.body.row.version, app1.body.row.version);
  const appB = await cb.post("/api/transactions/" + txBig.id + "/appreciate", undefined, { ledger: couple.id });
  assert.deepEqual(appB.body.row.appreciated_by.sort(), [couple.ownerMember.id, couple.joinerMember.id].sort());

  const txBig2 = await pushOp(a, couple.id, "transactions", randomUUID(), {
    kind: "expense", date: a.today, account_id: acc.id, category_id: cat.id, amount: 200000, note: "Dari A",
  });
  review = await cb.get("/api/review", { ledger: couple.id });
  assert.equal(review.body.items.length, 1);
  assert.equal(review.body.items[0].id, txBig2.id);
  assert.equal(review.body.items[0].member_name, "Anggota A");

  // Non-approved transactions cannot be marked seen.
  srv.db.prepare("UPDATE transactions SET approval_status = 'pending' WHERE id = ?").run(txSmall.id);
  const pendingSeen = await ca.post("/api/transactions/" + txSmall.id + "/seen", undefined, { ledger: couple.id });
  assert.equal(pendingSeen.status, 409);
  assert.equal(pendingSeen.body.code, "not_approved");

  const missing = await ca.post("/api/transactions/" + randomUUID() + "/seen", undefined, { ledger: couple.id });
  assert.equal(missing.status, 404);

  // Threshold 0 -> empty list.
  await srv.raw("PATCH", "/api/spaces/" + couple.id, { cookie: a.cookie, body: { review_threshold: 0 } });
  review = await ca.get("/api/review", { ledger: couple.id });
  assert.equal(review.body.threshold, 0);
  assert.equal(review.body.items.length, 0);
});

test("couple extras: schedule, journal, info, simulations CRUD and privacy", async () => {
  const c = await srv.register("cpl-c", "Anggota C");
  const d = await srv.register("cpl-d", "Anggota D");
  const cc = srv.client(c), cd = srv.client(d);
  const couple = await makeCouple(c, d);

  // --- Schedule ---
  const s1 = await cc.post("/api/schedule", {
    title: "Makan malam", date: "2026-12-31", start_time: "19:00", end_time: "21:00",
    member_id: couple.ownerMember.id, estimated_amount: 200000, note: "Keluarga",
  }, { ledger: couple.id });
  assert.equal(s1.status, 201, JSON.stringify(s1.body));
  assert.equal(s1.body.item.title, "Makan malam");
  assert.equal(s1.body.item.member_name, "Anggota C");
  assert.equal(s1.body.item.estimated_amount, 200000);
  const s2 = await cc.post("/api/schedule", { title: "Sarapan", date: "2026-12-20", start_time: null, end_time: null }, { ledger: couple.id });
  assert.equal(s2.status, 201, JSON.stringify(s2.body));
  assert.equal(s2.body.item.start_time, null);

  let list = await cd.get("/api/schedule", { ledger: couple.id });
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map((x) => x.title), ["Sarapan", "Makan malam"]);

  for (const bad of [
    { title: "   ", date: "2026-12-21" },
    { title: "X", date: "2026-02-30" },
    { title: "X", date: "2026-12-21", start_time: "25:00" },
    { title: "X", date: "2026-12-21", member_id: "bukan-anggota" },
    { title: "X", date: "2026-12-21", estimated_amount: -1 },
    { title: "X", date: "2026-12-21", note: "x".repeat(501) },
  ]) {
    const r = await cc.post("/api/schedule", bad, { ledger: couple.id });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(bad));
  }

  const patched = await cd.patch("/api/schedule/" + s1.body.item.id, { title: "Makan malam keluarga", estimated_amount: 250000 }, { ledger: couple.id });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.item.title, "Makan malam keluarga");
  assert.equal(patched.body.item.estimated_amount, 250000);
  const delS = await cd.del("/api/schedule/" + s2.body.item.id, { ledger: couple.id });
  assert.equal(delS.status, 200);
  list = await cc.get("/api/schedule", { ledger: couple.id });
  assert.equal(list.body.items.length, 1);

  // --- Journal ---
  const jShared = await cc.post("/api/journal", { title: "Rencana liburan", body: "Ke Bali", visibility: "shared", prompt_key: "impian" }, { ledger: couple.id });
  assert.equal(jShared.status, 201, JSON.stringify(jShared.body));
  assert.equal(jShared.body.item.author_member_id, couple.ownerMember.id);
  assert.equal(jShared.body.item.author_name, "Anggota C");
  assert.equal(jShared.body.item.prompt_key, "impian");
  const jPriv = await cc.post("/api/journal", { title: "Rahasia", body: "Hanya saya", visibility: "private" }, { ledger: couple.id });
  assert.equal(jPriv.status, 201, JSON.stringify(jPriv.body));
  assert.equal(jPriv.body.item.visibility, "private");

  let jList = await cd.get("/api/journal", { ledger: couple.id });
  assert.equal(jList.status, 200);
  assert.deepEqual(jList.body.items.map((x) => x.title), ["Rencana liburan"]);
  assert.equal((await cd.patch("/api/journal/" + jShared.body.item.id, { title: "Diubah D" }, { ledger: couple.id })).status, 403);
  assert.equal((await cd.del("/api/journal/" + jShared.body.item.id, { ledger: couple.id })).status, 403);

  const jPatch = await cc.patch("/api/journal/" + jShared.body.item.id, { title: "Liburan keluarga" }, { ledger: couple.id });
  assert.equal(jPatch.status, 200, JSON.stringify(jPatch.body));
  assert.equal(jPatch.body.item.title, "Liburan keluarga");

  const jBad = await cc.post("/api/journal", { title: "X", body: "x".repeat(5001) }, { ledger: couple.id });
  assert.equal(jBad.status, 400);
  assert.equal((await cc.post("/api/journal", { title: "X", visibility: "public" }, { ledger: couple.id })).status, 400);
  assert.equal((await cc.post("/api/journal", { body: "tanpa judul" }, { ledger: couple.id })).status, 400);

  const jDPriv = await cd.post("/api/journal", { title: "Catatan D", visibility: "private" }, { ledger: couple.id });
  assert.equal(jDPriv.status, 201);
  jList = await cc.get("/api/journal", { ledger: couple.id });
  assert.deepEqual(jList.body.items.map((x) => x.title).sort(), ["Liburan keluarga", "Rahasia"].sort());
  jList = await cd.get("/api/journal", { ledger: couple.id });
  assert.ok(jList.body.items.some((x) => x.title === "Catatan D"));
  assert.ok(!jList.body.items.some((x) => x.title === "Liburan keluarga" && x.visibility === "private"));
  assert.equal((await cc.del("/api/journal/" + jPriv.body.item.id, { ledger: couple.id })).status, 200);

  // --- Info vault ---
  const iShared = await cc.post("/api/info", { title: "WiFi", category: "rumah", content: "SSID", contact: "0812", visibility: "shared" }, { ledger: couple.id });
  assert.equal(iShared.status, 201, JSON.stringify(iShared.body));
  assert.equal(iShared.body.item.owner_member_id, couple.ownerMember.id);
  assert.equal(iShared.body.item.owner_name, "Anggota C");
  assert.equal(iShared.body.item.category, "rumah");
  const iPriv = await cc.post("/api/info", { title: "Kode brankas", visibility: "private" }, { ledger: couple.id });
  assert.equal(iPriv.status, 201);
  assert.equal(iPriv.body.item.category, "catatan");

  let iList = await cd.get("/api/info", { ledger: couple.id });
  assert.deepEqual(iList.body.items.map((x) => x.title), ["WiFi"]);
  assert.equal((await cd.patch("/api/info/" + iShared.body.item.id, { title: "Diubah D" }, { ledger: couple.id })).status, 403);
  assert.equal((await cd.del("/api/info/" + iShared.body.item.id, { ledger: couple.id })).status, 403);
  const iPatch = await cc.patch("/api/info/" + iShared.body.item.id, { content: "SSID baru" }, { ledger: couple.id });
  assert.equal(iPatch.status, 200);
  assert.equal(iPatch.body.item.content, "SSID baru");
  const iDPriv = await cd.post("/api/info", { title: "Info D", visibility: "private" }, { ledger: couple.id });
  assert.equal(iDPriv.status, 201);
  iList = await cc.get("/api/info", { ledger: couple.id });
  assert.ok(!iList.body.items.some((x) => x.title === "Info D"));
  assert.ok(iList.body.items.some((x) => x.title === "Kode brankas"));
  assert.equal((await cc.del("/api/info/" + iShared.body.item.id, { ledger: couple.id })).status, 200);
  iList = await cd.get("/api/info", { ledger: couple.id });
  assert.deepEqual(iList.body.items.map((x) => x.title), ["Info D"]);
  const cInfoAfter = await cc.get("/api/info", { ledger: couple.id });
  assert.ok(cInfoAfter.body.items.some((x) => x.title === "Kode brankas"));
  assert.ok(!cInfoAfter.body.items.some((x) => x.title === "Info D"));

  // --- Simulations ---
  const sim = await cc.post("/api/simulations", {
    title: "Beli vs sewa", months: 12,
    option_a_label: "Beli", option_a_upfront: 100000000, option_a_monthly: 500000,
    option_b_label: "Sewa", option_b_upfront: 0, option_b_monthly: 3000000,
  }, { ledger: couple.id });
  assert.equal(sim.status, 201, JSON.stringify(sim.body));
  assert.equal(sim.body.item.option_a_total, 106000000);
  assert.equal(sim.body.item.option_b_total, 36000000);
  assert.equal(sim.body.item.cheaper, "b");
  assert.equal(sim.body.item.saving, 70000000);

  const sims = await cd.get("/api/simulations", { ledger: couple.id });
  assert.equal(sims.body.items.length, 1);
  const simPatch = await cd.patch("/api/simulations/" + sim.body.item.id, { months: 24 }, { ledger: couple.id });
  assert.equal(simPatch.status, 200, JSON.stringify(simPatch.body));
  assert.equal(simPatch.body.item.option_a_total, 112000000);
  assert.equal(simPatch.body.item.option_b_total, 72000000);
  assert.equal(simPatch.body.item.cheaper, "b");
  const simPatch2 = await cd.patch("/api/simulations/" + sim.body.item.id, { option_b_monthly: 5000000 }, { ledger: couple.id });
  assert.equal(simPatch2.status, 200);
  assert.equal(simPatch2.body.item.option_b_total, 120000000);
  assert.equal(simPatch2.body.item.cheaper, "a");

  for (const bad of [
    { title: "X", months: 0, option_a_label: "A", option_b_label: "B" },
    { title: "X", months: 601, option_a_label: "A", option_b_label: "B" },
    { months: 12, option_a_label: "A", option_b_label: "B" },
    { title: "X", months: 12, option_a_label: "A", option_b_label: "B", option_a_upfront: -5 },
  ]) {
    const r = await cc.post("/api/simulations", bad, { ledger: couple.id });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(bad));
  }
  assert.equal((await cd.del("/api/simulations/" + sim.body.item.id, { ledger: couple.id })).status, 200);
  assert.equal((await cc.get("/api/simulations", { ledger: couple.id })).body.items.length, 0);

  // Extras also work in a personal space.
  const personalSchedule = await cd.get("/api/schedule", { ledger: d.personal });
  assert.equal(personalSchedule.status, 200);
  assert.deepEqual(personalSchedule.body.items, []);
});

test("business: roles, approvals, rejection and P&L", async () => {
  const owner = await srv.register("biz-owner", "Pemilik");
  const manager = await srv.register("biz-mgr", "Manajer");
  const admin = await srv.register("biz-adm", "Admin");
  const co = srv.client(owner), cm = srv.client(manager), cad = srv.client(admin);

  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "business", name: "Usaha Uji" } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const bizId = created.body.space.id;

  const invM = await srv.raw("POST", "/api/spaces/" + bizId + "/invites", { cookie: owner.cookie, body: { role: "manager" } });
  assert.equal(invM.status, 201, JSON.stringify(invM.body));
  assert.equal(invM.body.role, "manager");
  const joinM = await srv.raw("POST", "/api/spaces/join", { cookie: manager.cookie, body: { code: invM.body.code } });
  assert.equal(joinM.status, 200, JSON.stringify(joinM.body));
  assert.equal(joinM.body.space.role, "manager");

  const invA = await srv.raw("POST", "/api/spaces/" + bizId + "/invites", { cookie: owner.cookie, body: { role: "admin" } });
  assert.equal(invA.status, 201, JSON.stringify(invA.body));
  assert.equal(invA.body.role, "admin");
  const joinA = await srv.raw("POST", "/api/spaces/join", { cookie: admin.cookie, body: { code: invA.body.code } });
  assert.equal(joinA.status, 200, JSON.stringify(joinA.body));
  assert.equal(joinA.body.space.role, "admin");

  const meM = await cm.get("/api/me", { ledger: bizId });
  const meA = await cad.get("/api/me", { ledger: bizId });
  assert.equal(meM.body.member.public_role, "manager");
  assert.equal(meM.body.member.role, "admin");
  assert.equal(meA.body.member.public_role, "admin");
  assert.equal(meA.body.member.role, "member");

  const patch = await srv.raw("PATCH", "/api/spaces/" + bizId, { cookie: owner.cookie, body: { approval_required: true, approval_threshold: 0 } });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));

  const { accounts, categories } = await refs(owner, bizId);
  const acc = accounts.find((x) => x.kind === "cash");
  const catExp = categories.find((x) => x.kind === "expense" && !x.parent_id && x.name === "Makan & Minum");
  const catPrive = categories.find((x) => x.system_key === "owner_draw");
  const catCapital = categories.find((x) => x.system_key === "owner_capital");
  assert.ok(acc && catExp && catPrive && catCapital);
  const today = owner.today;

  // Manager + admin transactions become pending; owner's are auto-approved.
  const txM1 = await pushOp(manager, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catExp.id, amount: 150000, note: "M1" });
  assert.equal(txM1.approval_status, "pending");
  assert.equal(txM1.approved_by, null);
  const txA1 = await pushOp(admin, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catExp.id, amount: 50000, note: "G1" });
  assert.equal(txA1.approval_status, "pending");
  const txE1 = await pushOp(owner, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catExp.id, amount: 100000, note: "E1" });
  assert.equal(txE1.approval_status, "approved");
  const txE2 = await pushOp(owner, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catPrive.id, amount: 50000, note: "Prive" });
  assert.equal(txE2.approval_status, "approved");
  const txE3 = await pushOp(owner, bizId, "transactions", randomUUID(), { kind: "income", date: today, account_id: acc.id, category_id: catCapital.id, amount: 1000000, note: "Modal" });
  assert.equal(txE3.approval_status, "approved");

  // Balances/reports ignore pending transactions.
  const txList = await co.get("/api/transactions?limit=500", { ledger: bizId });
  assert.equal(txList.status, 200);
  assert.deepEqual(txList.body.items.map((x) => x.id).sort(), [txE1.id, txE2.id, txE3.id].sort());
  assert.ok(!txList.body.items.some((x) => x.id === txM1.id || x.id === txA1.id));

  // Approval listing: owner sees all pending/rejected, others only their own.
  let approvals = await co.get("/api/approvals", { ledger: bizId });
  assert.equal(approvals.status, 200, JSON.stringify(approvals.body));
  assert.equal(approvals.body.items.length, 2);
  const apG = approvals.body.items.find((x) => x.id === txA1.id);
  const apM = approvals.body.items.find((x) => x.id === txM1.id);
  assert.ok(apG && apM);
  assert.equal(apM.member_name, "Manajer");
  assert.equal(apM.category_name, catExp.name);
  assert.equal(apM.account_name, acc.name);
  assert.equal(apG.member_name, "Admin");
  assert.equal(approvals.body.items[0].id, txA1.id);
  assert.equal((await cm.get("/api/approvals", { ledger: bizId })).body.items.length, 1);
  assert.equal((await cm.get("/api/approvals", { ledger: bizId })).body.items[0].id, txM1.id);
  assert.equal((await cad.get("/api/approvals", { ledger: bizId })).body.items[0].id, txA1.id);
  assert.equal((await co.get("/api/approvals", { ledger: owner.personal })).status, 400);

  // Only the owner approves; approving twice conflicts.
  assert.equal((await cm.post("/api/approvals/" + txM1.id + "/approve", undefined, { ledger: bizId })).status, 403);
  const approve = await co.post("/api/approvals/" + txM1.id + "/approve", undefined, { ledger: bizId });
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  assert.equal(approve.body.ok, true);
  assert.equal(approve.body.transaction.approval_status, "approved");
  assert.equal(approve.body.transaction.approved_by, (await co.get("/api/me", { ledger: bizId })).body.member.id);
  assert.ok(approve.body.transaction.approved_at);
  assert.equal(approve.body.transaction.rejection_reason, "");
  assert.ok(approve.body.transaction.version > txM1.version);
  const again = await co.post("/api/approvals/" + txM1.id + "/approve", undefined, { ledger: bizId });
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "not_pending");

  // Owner cannot approve a transaction they created (even if forced to pending).
  srv.db.prepare("UPDATE transactions SET approval_status = 'pending', approved_by = NULL, approved_at = NULL WHERE id = ?").run(txE1.id);
  const own = await co.post("/api/approvals/" + txE1.id + "/approve", undefined, { ledger: bizId });
  assert.equal(own.status, 403);
  assert.equal(own.body.code, "own_transaction");
  srv.db.prepare("UPDATE transactions SET approval_status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run((await co.get("/api/me", { ledger: bizId })).body.member.id, new Date().toISOString(), txE1.id);

  // Rejection requires a trimmed reason of 1-300 characters.
  for (const body of [{}, { reason: "   " }, { reason: "x".repeat(301) }, { reason: 123 }]) {
    const r = await co.post("/api/approvals/" + txA1.id + "/reject", body, { ledger: bizId });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(body));
  }
  assert.equal((await cm.post("/api/approvals/" + txA1.id + "/reject", { reason: "x" }, { ledger: bizId })).status, 403);
  const reject = await co.post("/api/approvals/" + txA1.id + "/reject", { reason: "  Nota belum lengkap  " }, { ledger: bizId });
  assert.equal(reject.status, 200, JSON.stringify(reject.body));
  assert.equal(reject.body.transaction.approval_status, "rejected");
  assert.equal(reject.body.transaction.rejection_reason, "Nota belum lengkap");
  assert.equal(reject.body.transaction.approved_by, (await co.get("/api/me", { ledger: bizId })).body.member.id);
  const rejectAgain = await co.post("/api/approvals/" + txA1.id + "/approve", undefined, { ledger: bizId });
  assert.equal(rejectAgain.status, 409);
  approvals = await cad.get("/api/approvals", { ledger: bizId });
  assert.equal(approvals.body.items.length, 1);
  assert.equal(approvals.body.items[0].id, txA1.id);
  assert.equal(approvals.body.items[0].rejection_reason, "Nota belum lengkap");
  assert.equal((await co.get("/api/approvals", { ledger: bizId })).body.items.length, 1);

  // Threshold: transactions up to the threshold auto-approve, above it stay pending.
  const thr = await srv.raw("PATCH", "/api/spaces/" + bizId, { cookie: owner.cookie, body: { approval_threshold: 200000 } });
  assert.equal(thr.status, 200, JSON.stringify(thr.body));
  const txM2 = await pushOp(manager, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catExp.id, amount: 100000, note: "M2" });
  assert.equal(txM2.approval_status, "approved");
  const txM3 = await pushOp(manager, bizId, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: catExp.id, amount: 500000, note: "M3" });
  assert.equal(txM3.approval_status, "pending");

  // P&L: approved incomes/expenses only, Prive categories included, pending/rejected excluded.
  const pnl = await co.get("/api/business/pnl", { ledger: bizId });
  assert.equal(pnl.status, 200, JSON.stringify(pnl.body));
  const bounds = monthBounds(today);
  assert.equal(pnl.body.from, bounds.from);
  assert.equal(pnl.body.to, bounds.to);
  assert.equal(pnl.body.income, 1000000);
  assert.equal(pnl.body.expense, 400000);
  assert.equal(pnl.body.net, 600000);
  assert.equal(pnl.body.tx_count, 5);
  const pnlCats = pnl.body.categories;
  const makan = pnlCats.find((x) => x.name === "Makan & Minum");
  const prive = pnlCats.find((x) => x.name === "Prive Owner");
  const modal = pnlCats.find((x) => x.name === "Modal Owner");
  assert.ok(makan && prive && modal, JSON.stringify(pnlCats));
  assert.equal(makan.kind, "expense");
  assert.equal(makan.amount, 350000);
  assert.equal(prive.kind, "expense");
  assert.equal(prive.amount, 50000);
  assert.equal(prive.budget_group, "want");
  assert.equal(modal.kind, "income");
  assert.equal(modal.amount, 1000000);

  const pnlEmpty = await co.get("/api/business/pnl?from=2000-01-01&to=2000-01-31", { ledger: bizId });
  assert.equal(pnlEmpty.status, 200);
  assert.equal(pnlEmpty.body.income, 0);
  assert.equal(pnlEmpty.body.expense, 0);
  assert.equal(pnlEmpty.body.net, 0);
  assert.equal(pnlEmpty.body.tx_count, 0);
  assert.deepEqual(pnlEmpty.body.categories, []);
  assert.equal((await co.get("/api/business/pnl?from=2026-02-01&to=2026-01-01", { ledger: bizId })).status, 400);
  assert.equal((await co.get("/api/business/pnl?from=kemarin", { ledger: bizId })).status, 400);
  assert.equal((await co.get("/api/business/pnl", { ledger: owner.personal })).status, 400);
});

test("assets: CRUD and depreciation math", async () => {
  const u = await srv.register("asset-u", "Pemilik Aset");
  const cu = srv.client(u);
  const today = u.today;
  const { accounts } = await refs(u, u.personal);
  const acc = accounts.find((x) => x.kind === "cash");
  const p24 = shiftMonths(today, -24);
  const p12 = shiftMonths(today, -12);
  const e24 = elapsedMonths(p24, today);
  const e12 = elapsedMonths(p12, today);
  assert.ok(e24 === 24 || e24 === 23);

  // 1) current_value overrides depreciation.
  const a1 = await cu.post("/api/assets", {
    name: "Laptop", purchase_value: 10000000, purchase_date: p24, current_value: 7500000,
    depreciation_method: "declining", depreciation_rate: 10,
  }, { ledger: u.personal });
  assert.equal(a1.status, 201, JSON.stringify(a1.body));
  assert.equal(a1.body.item.value, 7500000);
  assert.equal(a1.body.item.family_value, 7500000);
  assert.equal(a1.body.item.elapsed_months, e24);

  // 2) straight-line with useful life, 50% ownership, linked liability account.
  const a2 = await cu.post("/api/assets", {
    name: "Motor", purchase_value: 12000000, purchase_date: p12, depreciation_method: "straight_line",
    useful_life_months: 24, ownership_share: 50, liability_account_id: acc.id,
  }, { ledger: u.personal });
  assert.equal(a2.status, 201, JSON.stringify(a2.body));
  const exp2 = Math.round(12000000 * (1 - Math.min(1, e12 / 24)));
  assert.equal(a2.body.item.value, exp2);
  assert.equal(a2.body.item.family_value, Math.round(exp2 * 0.5));
  assert.equal(a2.body.item.liability.id, acc.id);
  assert.equal(a2.body.item.liability.name, acc.name);

  // 3) straight-line by annual rate without useful life.
  const a3 = await cu.post("/api/assets", {
    name: "Meja", purchase_value: 12000000, purchase_date: p24, depreciation_method: "straight_line", depreciation_rate: 20,
  }, { ledger: u.personal });
  assert.equal(a3.status, 201, JSON.stringify(a3.body));
  const exp3 = Math.max(0, Math.round(12000000 * (1 - 0.2 * (e24 / 12))));
  assert.equal(a3.body.item.value, exp3);

  // 4) declining balance.
  const a4 = await cu.post("/api/assets", {
    name: "HP", purchase_value: 10000000, purchase_date: p24, depreciation_method: "declining", depreciation_rate: 10,
  }, { ledger: u.personal });
  assert.equal(a4.status, 201, JSON.stringify(a4.body));
  const exp4 = Math.max(0, Math.round(10000000 * Math.pow(0.9, e24 / 12)));
  assert.equal(a4.body.item.value, exp4);
  if (e24 === 24) {
    assert.equal(exp3, 7200000);
    assert.equal(exp4, 8100000);
  }

  // 5) method none -> purchase value; 80% ownership.
  const a5 = await cu.post("/api/assets", {
    name: "Emas", purchase_value: 5000000, purchase_date: p24, depreciation_method: "none", ownership_share: 80,
  }, { ledger: u.personal });
  assert.equal(a5.status, 201, JSON.stringify(a5.body));
  assert.equal(a5.body.item.value, 5000000);
  assert.equal(a5.body.item.family_value, 4000000);

  const list = await cu.get("/api/assets", { ledger: u.personal });
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 5);
  assert.deepEqual(list.body.summary, {
    count: 5,
    purchase_total: 10000000 + 12000000 + 12000000 + 10000000 + 5000000,
    current_total: 7500000 + exp2 + exp3 + exp4 + 5000000,
    family_total: 7500000 + Math.round(exp2 * 0.5) + exp3 + exp4 + 4000000,
  });

  // Validation failures.
  for (const bad of [
    { name: "X", purchase_value: 1000, purchase_date: "2026-02-30" },
    { name: "X", purchase_value: 1000, purchase_date: p24, ownership_share: 0 },
    { name: "X", purchase_value: 1000, purchase_date: p24, ownership_share: 100.1 },
    { name: "X", purchase_value: 1000, purchase_date: p24, useful_life_months: 0 },
    { name: "X", purchase_value: 1000, purchase_date: p24, useful_life_months: 1201 },
    { name: "X", purchase_value: 1000, purchase_date: p24, depreciation_rate: 101 },
    { name: "X", purchase_value: 1000, purchase_date: p24, depreciation_method: "fancy" },
    { name: "X", purchase_value: -1, purchase_date: p24 },
    { name: "X", purchase_value: 1000, purchase_date: p24, current_value: -5 },
    { name: "X", purchase_value: 1000, purchase_date: p24, liability_account_id: randomUUID() },
    { name: "X", purchase_value: 1000, purchase_date: p24, note: "x".repeat(1001) },
    { name: "", purchase_value: 1000, purchase_date: p24 },
    { purchase_value: 1000, purchase_date: p24 },
  ]) {
    const r = await cu.post("/api/assets", bad, { ledger: u.personal });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(bad));
  }

  // PATCH: set/clear current_value and rename.
  const patched = await cu.patch("/api/assets/" + a2.body.item.id, { current_value: 9000000, name: "Motor Baru" }, { ledger: u.personal });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.item.value, 9000000);
  assert.equal(patched.body.item.family_value, 4500000);
  assert.equal(patched.body.item.name, "Motor Baru");
  const cleared = await cu.patch("/api/assets/" + a2.body.item.id, { current_value: null }, { ledger: u.personal });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.item.value, exp2);
  assert.equal(cleared.body.item.family_value, Math.round(exp2 * 0.5));
  assert.equal((await cu.patch("/api/assets/" + a2.body.item.id, { ownership_share: 0 }, { ledger: u.personal })).status, 400);

  // Soft delete + ledger isolation.
  assert.equal((await cu.del("/api/assets/" + a3.body.item.id, { ledger: u.personal })).status, 200);
  const after = await cu.get("/api/assets", { ledger: u.personal });
  assert.equal(after.body.items.length, 4);
  assert.ok(!after.body.items.some((x) => x.id === a3.body.item.id));
  const other = await srv.register("asset-o", "Lain");
  const co = srv.client(other);
  assert.equal((await co.get("/api/assets", { ledger: other.personal })).body.items.length, 0);
  assert.equal((await co.patch("/api/assets/" + a1.body.item.id, { name: "Ambil" }, { ledger: other.personal })).status, 404);
  assert.equal((await co.del("/api/assets/" + a1.body.item.id, { ledger: other.personal })).status, 404);
});

test("investments: buy/sell/dividend, summary, targets and isolation", async () => {
  const u = await srv.register("inv-u", "Investor");
  const cu = srv.client(u);
  const ledger = u.personal;

  const created = await cu.post("/api/investments", {
    type: "stock", symbol: "BBCA.JK", name: "Bank Central Asia", unit: "lembar", price_source: "manual",
    quantity: 10, avg_cost: 9000, buy_date: "2026-01-05", target_pct: 40,
  }, { ledger });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const inv = created.body.investment;
  assert.equal(inv.quantity, 10);
  assert.equal(inv.avg_cost, 9000);
  assert.equal(inv.current_price, 9000);
  assert.equal(inv.market_value, 90000);
  assert.equal(inv.cost_basis, 90000);
  assert.equal(inv.unrealized, 0);
  assert.equal(inv.trades_count, 1);
  assert.equal(inv.target_pct, 40);

  let trades = await cu.get("/api/investments/" + inv.id + "/trades", { ledger });
  assert.equal(trades.status, 200);
  assert.equal(trades.body.items.length, 1);
  assert.equal(trades.body.items[0].kind, "buy");
  assert.equal(trades.body.items[0].date, "2026-01-05");
  assert.equal(trades.body.items[0].quantity, 10);
  assert.equal(trades.body.items[0].price, 9000);
  assert.equal(trades.body.items[0].amount, 90000);
  assert.equal(trades.body.items[0].note, "Pembelian awal");

  // Buy 10 more at 12,000 -> avg cost becomes 10,500.
  const buy = await cu.post("/api/investments/" + inv.id + "/trades", { kind: "buy", date: "2026-02-01", quantity: 10, price: 12000, note: "Tambah" }, { ledger });
  assert.equal(buy.status, 201, JSON.stringify(buy.body));
  assert.equal(buy.body.trade.amount, 120000);
  assert.equal(buy.body.investment.quantity, 20);
  assert.equal(buy.body.investment.avg_cost, 10500);
  assert.equal(buy.body.investment.market_value, 210000);
  assert.equal(buy.body.investment.cost_basis, 210000);
  assert.equal(buy.body.investment.unrealized, 0);

  // Sell 5 at 13,000 -> quantity 15, avg cost unchanged.
  const sell = await cu.post("/api/investments/" + inv.id + "/trades", { kind: "sell", date: "2026-03-01", quantity: 5, price: 13000 }, { ledger });
  assert.equal(sell.status, 201, JSON.stringify(sell.body));
  assert.equal(sell.body.trade.amount, 65000);
  assert.equal(sell.body.investment.quantity, 15);
  assert.equal(sell.body.investment.avg_cost, 10500);
  assert.equal(sell.body.investment.market_value, 157500);
  assert.equal(sell.body.investment.cost_basis, 157500);

  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "sell", date: "2026-03-02", quantity: 16, price: 13000 }, { ledger })).status, 400);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "sell", date: "2026-03-02", quantity: 0, price: 13000 }, { ledger })).status, 400);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "buy", date: "2026-03-02", quantity: 1, price: -1 }, { ledger })).status, 400);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "split", date: "2026-03-02", quantity: 1, price: 1 }, { ledger })).status, 400);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "buy", date: "2026-13-01", quantity: 1, price: 1 }, { ledger })).status, 400);

  // Dividend leaves quantity and average cost untouched.
  const div = await cu.post("/api/investments/" + inv.id + "/trades", { kind: "dividend", date: "2026-04-01", amount: 25000, note: "Dividen" }, { ledger });
  assert.equal(div.status, 201, JSON.stringify(div.body));
  assert.equal(div.body.trade.amount, 25000);
  assert.equal(div.body.trade.quantity, 0);
  assert.equal(div.body.trade.price, 0);
  assert.equal(div.body.investment.quantity, 15);
  assert.equal(div.body.investment.avg_cost, 10500);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "dividend", date: "2026-04-02", amount: 0 }, { ledger })).status, 400);
  assert.equal((await cu.post("/api/investments/" + inv.id + "/trades", { kind: "dividend", date: "2026-04-02", amount: 10.5 }, { ledger })).status, 400);

  trades = await cu.get("/api/investments/" + inv.id + "/trades", { ledger });
  assert.equal(trades.body.items.length, 4);
  assert.deepEqual(trades.body.items.map((t) => t.kind), ["dividend", "sell", "buy", "buy"]);

  // PATCH: price and metadata; non-editable fields are ignored.
  const patch = await cu.patch("/api/investments/" + inv.id, { current_price: 14000, name: "BCA Baru", note: "uji", quantity: 999 }, { ledger });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  assert.equal(patch.body.investment.current_price, 14000);
  assert.equal(patch.body.investment.name, "BCA Baru");
  assert.equal(patch.body.investment.quantity, 15);
  assert.equal(patch.body.investment.market_value, 210000);
  assert.equal(patch.body.investment.cost_basis, 157500);
  assert.equal(patch.body.investment.unrealized, 52500);
  assert.equal((await cu.patch("/api/investments/" + inv.id, { target_pct: 101 }, { ledger })).status, 400);
  assert.equal((await cu.patch("/api/investments/" + inv.id, { price_source: "bloomberg" }, { ledger })).status, 400);
  assert.equal((await cu.patch("/api/investments/" + inv.id, { account_id: randomUUID() }, { ledger })).status, 400);

  // Second holding (crypto) for allocation summary.
  const crypto = await cu.post("/api/investments", {
    type: "crypto", symbol: "bitcoin", name: "Bitcoin", price_source: "coingecko",
    quantity: 2, avg_cost: 500000, buy_date: "2026-01-10",
  }, { ledger });
  assert.equal(crypto.status, 201, JSON.stringify(crypto.body));
  assert.equal(crypto.body.investment.current_price, 500000);
  assert.equal(crypto.body.investment.market_value, 1000000);

  let invList = await cu.get("/api/investments", { ledger });
  assert.equal(invList.status, 200);
  assert.equal(invList.body.items.length, 2);
  const summary = invList.body.summary;
  assert.equal(summary.market_value, 1210000);
  assert.equal(summary.cost_basis, 1157500);
  assert.equal(summary.unrealized, 52500);
  assert.equal(summary.by_type.stock.value, 210000);
  assert.equal(summary.by_type.crypto.value, 1000000);
  assert.ok(Math.abs(summary.by_type.stock.pct - 17.36) < 0.01, String(summary.by_type.stock.pct));
  assert.ok(Math.abs(summary.by_type.crypto.pct - 82.64) < 0.01, String(summary.by_type.crypto.pct));
  assert.equal(summary.monthly_dividends, 0);
  assert.deepEqual(invList.body.targets, {});

  // Validation failures on create.
  for (const bad of [
    { type: "property", symbol: "X", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-01-01" },
    { type: "stock", symbol: "", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-01-01" },
    { type: "stock", symbol: "X", name: "X", quantity: 0, avg_cost: 1, buy_date: "2026-01-01" },
    { type: "stock", symbol: "X", name: "X", quantity: 1, avg_cost: -1, buy_date: "2026-01-01" },
    { type: "stock", symbol: "X", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-02-30" },
    { type: "stock", symbol: "X", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-01-01", price_source: "x" },
    { type: "stock", symbol: "X", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-01-01", target_pct: 101 },
    { type: "stock", symbol: "X", name: "X", quantity: 1, avg_cost: 1, buy_date: "2026-01-01", account_id: randomUUID() },
  ]) {
    assert.equal((await cu.post("/api/investments", bad, { ledger })).status, 400, "expected 400 for " + JSON.stringify(bad));
  }

  // Allocation targets: validated, persisted in settings with a change_log entry.
  const put = await cu.put("/api/investments/targets", { targets: { stock: 60, crypto: 30 } }, { ledger });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual(put.body.targets, { stock: 60, crypto: 30 });
  invList = await cu.get("/api/investments", { ledger });
  assert.deepEqual(invList.body.targets, { stock: 60, crypto: 30 });
  const settingRow = srv.db.prepare("SELECT value, key, member_id FROM settings WHERE ledger_id = ? AND id = 'L:investment_targets'").get(ledger);
  assert.equal(settingRow.key, "investment_targets");
  assert.equal(settingRow.member_id, null);
  assert.deepEqual(JSON.parse(settingRow.value), { stock: 60, crypto: 30 });
  const logRow = srv.db.prepare("SELECT seq FROM change_log WHERE ledger_id = ? AND entity = 'settings' AND row_id = 'L:investment_targets' ORDER BY seq DESC LIMIT 1").get(ledger);
  assert.ok(logRow && logRow.seq > 0);

  for (const badTargets of [
    { targets: { stock: 60, crypto: 50 } },
    { targets: { stock: 101 } },
    { targets: { stock: -1 } },
    { targets: { property: 10 } },
    { targets: [10] },
  ]) {
    const r = await cu.put("/api/investments/targets", badTargets, { ledger });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(badTargets));
  }
  const put2 = await cu.put("/api/investments/targets", { targets: { stock: 100 } }, { ledger });
  assert.equal(put2.status, 200);
  assert.deepEqual((await cu.get("/api/investments", { ledger })).body.targets, { stock: 100 });

  // Delete: soft deletes the investment and its trades.
  const del = await cu.del("/api/investments/" + crypto.body.investment.id, { ledger });
  assert.equal(del.status, 200);
  invList = await cu.get("/api/investments", { ledger });
  assert.equal(invList.body.items.length, 1);
  assert.ok(!invList.body.items.some((x) => x.id === crypto.body.investment.id));
  assert.equal((await cu.get("/api/investments/" + crypto.body.investment.id + "/trades", { ledger })).status, 404);
  const liveTrades = srv.db.prepare("SELECT COUNT(*) AS n FROM investment_trades WHERE investment_id = ? AND deleted_at IS NULL").get(crypto.body.investment.id);
  assert.equal(Number(liveTrades.n), 0);

  // Manual-only portfolio: refresh touches nothing and makes no network calls.
  const refresh = await cu.post("/api/market/refresh", undefined, { ledger });
  assert.equal(refresh.status, 200, JSON.stringify(refresh.body));
  assert.deepEqual(refresh.body, { updated: 0, failed: 0, items: [] });

  // Cross-ledger isolation.
  const other = await srv.register("inv-o", "Lain");
  const co = srv.client(other);
  assert.equal((await co.get("/api/investments", { ledger: other.personal })).body.items.length, 0);
  assert.equal((await co.patch("/api/investments/" + inv.id, { name: "Ambil" }, { ledger: other.personal })).status, 404);
  assert.equal((await co.get("/api/investments/" + inv.id + "/trades", { ledger: other.personal })).status, 404);
});

test("dca: CRUD and validation", async () => {
  const u = await srv.register("dca-u", "Perencana");
  const cu = srv.client(u);
  const ledger = u.personal;
  const inv = await cu.post("/api/investments", { type: "stock", symbol: "BBCA.JK", name: "Saham Uji", quantity: 1, avg_cost: 1000, buy_date: "2026-01-01" }, { ledger });
  assert.equal(inv.status, 201);
  const invId = inv.body.investment.id;

  const p1 = await cu.post("/api/dca", { name: "DCA BBCA", amount: 500000, frequency: "monthly", day_of_month: 5, investment_id: invId, note: "rutin" }, { ledger });
  assert.equal(p1.status, 201, JSON.stringify(p1.body));
  assert.equal(p1.body.item.amount, 500000);
  assert.equal(p1.body.item.frequency, "monthly");
  assert.equal(p1.body.item.day_of_month, 5);
  assert.equal(p1.body.item.weekday, null);
  assert.equal(p1.body.item.active, true);
  assert.equal(p1.body.item.investment_id, invId);
  assert.equal(p1.body.item.investment_name, "Saham Uji");

  const p2 = await cu.post("/api/dca", { name: "DCA Mingguan", amount: 100000, frequency: "weekly", weekday: 1 }, { ledger });
  assert.equal(p2.status, 201, JSON.stringify(p2.body));
  assert.equal(p2.body.item.active, true);
  assert.equal(p2.body.item.day_of_month, null);

  let list = await cu.get("/api/dca", { ledger });
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 2);

  const patched = await cu.patch("/api/dca/" + p1.body.item.id, { amount: 750000, active: false, day_of_month: 10, note: "diubah" }, { ledger });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.item.amount, 750000);
  assert.equal(patched.body.item.active, false);
  assert.equal(patched.body.item.day_of_month, 10);
  assert.equal(patched.body.item.note, "diubah");

  for (const bad of [
    { name: "X", amount: 0, frequency: "monthly" },
    { name: "X", amount: 1000, frequency: "daily" },
    { name: "X", amount: 1000, frequency: "weekly", weekday: 8 },
    { name: "X", amount: 1000, frequency: "weekly", weekday: 0 },
    { name: "X", amount: 1000, frequency: "monthly", day_of_month: 32 },
    { name: "X", amount: 1000, frequency: "monthly", investment_id: "nope" },
    { name: "", amount: 1000, frequency: "monthly" },
    { name: "X", amount: 1000, frequency: "monthly", note: "x".repeat(301) },
  ]) {
    const r = await cu.post("/api/dca", bad, { ledger });
    assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(bad));
  }

  const other = await srv.register("dca-o", "Lain");
  const co = srv.client(other);
  assert.equal((await co.get("/api/dca", { ledger: other.personal })).body.items.length, 0);
  assert.equal((await co.patch("/api/dca/" + p1.body.item.id, { amount: 1 }, { ledger: other.personal })).status, 404);

  assert.equal((await cu.del("/api/dca/" + p2.body.item.id, { ledger })).status, 200);
  list = await cu.get("/api/dca", { ledger });
  assert.equal(list.body.items.length, 1);
  assert.equal((await cu.del("/api/dca/" + p2.body.item.id, { ledger })).status, 404);
});

test("market: ticker cache and auth", async () => {
  const u = await srv.register("mkt-u", "Pasar");
  const cu = srv.client(u);
  // Seed the 5-minute cache so the route returns immediately without any live network call.
  const sample = {
    updated_at: new Date().toISOString(),
    fx: [{ code: "USD", rate: 16000, source: "auto" }],
    crypto: [{ id: "bitcoin", symbol: "BTC", name: "Bitcoin", price_idr: 1500000000, change_24h: 1.25 }],
    gold_idr_per_gram: 1300000,
    silver_idr_per_gram: 15000,
    fear_greed: { value: 55, label: "Neutral" },
  };
  srv.db.prepare("INSERT INTO price_cache (cache_key, value, fetched_at) VALUES ('ticker', ?, ?) ON CONFLICT(cache_key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at")
    .run(JSON.stringify(sample), new Date().toISOString());
  const tick = await cu.get("/api/market/ticker", { ledger: u.personal });
  assert.equal(tick.status, 200, JSON.stringify(tick.body));
  assert.deepEqual(tick.body, sample);
  assert.equal(tick.body.fx[0].code, "USD");
  assert.equal(tick.body.crypto[0].id, "bitcoin");
  assert.equal(tick.body.fear_greed.value, 55);

  const noAuth = await srv.raw("GET", "/api/market/ticker");
  assert.equal(noAuth.status, 401);
});

test("gamification: streak, level, badges and badge persistence", async () => {
  const u = await srv.register("gam-u", "Pemain");
  const cu = srv.client(u);
  const today = u.today;
  const ledger = u.personal;

  let g = await cu.get("/api/gamification", { ledger });
  assert.equal(g.status, 200, JSON.stringify(g.body));
  assert.equal(g.body.streak, 1);
  assert.equal(g.body.longest_streak, 1);
  assert.deepEqual(g.body.level, { index: 0, name: "Benih", min_days: 0, next_days: 2 });
  assert.equal(g.body.next_level, "Tunas");
  assert.equal(g.body.badges.length, 10);
  assert.ok(g.body.badges.every((b) => b.earned === false && b.earned_at === null));
  assert.deepEqual(g.body.summary, { transactions: 0, active_days: 1 });
  const badge = (key) => g.body.badges.find((b) => b.key === key);
  assert.ok(badge("first_tx") && badge("tx_100") && badge("first_budget") && badge("goal_reached"));
  assert.ok(badge("first_investment") && badge("streak_7") && badge("streak_30"));
  assert.ok(badge("couple_space") && badge("business_space") && badge("pin_set"));

  // First transaction.
  const { accounts, categories } = await refs(u, ledger);
  const acc = accounts.find((x) => x.kind === "cash");
  const expCat = categories.find((x) => x.kind === "expense" && !x.parent_id);
  const incCat = categories.find((x) => x.kind === "income");
  const tx = await pushOp(u, ledger, "transactions", randomUUID(), { kind: "expense", date: today, account_id: acc.id, category_id: expCat.id, amount: 25000, note: "Pertama" });
  assert.equal(tx.approval_status, "approved");
  g = await cu.get("/api/gamification", { ledger });
  assert.equal(g.body.summary.transactions, 1);
  const firstEarnedAt = badge("first_tx").earned_at;
  assert.ok(badge("first_tx").earned && typeof firstEarnedAt === "string");

  // Budget.
  await pushOp(u, ledger, "budgets", "bud:" + expCat.id + ":" + today.slice(0, 7), {
    category_id: expCat.id, month: today.slice(0, 7), amount: 500000, carry_over: false,
  });
  // Goal achieved.
  await pushOp(u, ledger, "goals", randomUUID(), { name: "Dana darurat", target_amount: 1000000, achieved_at: today });
  // Investment via API.
  const inv = await cu.post("/api/investments", { type: "stock", symbol: "BBCA.JK", name: "Saham", quantity: 1, avg_cost: 1000, buy_date: today }, { ledger });
  assert.equal(inv.status, 201);
  // App PIN.
  const pin = await cu.post("/api/auth/pin", { pin: "123456", password: "password123" });
  assert.equal(pin.status, 200, JSON.stringify(pin.body));

  g = await cu.get("/api/gamification", { ledger });
  assert.ok(badge("first_budget").earned);
  assert.ok(badge("goal_reached").earned);
  assert.ok(badge("first_investment").earned);
  assert.ok(badge("pin_set").earned);
  assert.equal(badge("first_tx").earned_at, firstEarnedAt);
  assert.ok(!badge("streak_7").earned);

  // Couple space with two members -> couple_space.
  const partner = await srv.register("gam-p", "Pasangan");
  await makeCouple(u, partner, "Ruang Pemain");
  g = await cu.get("/api/gamification", { ledger });
  assert.ok(badge("couple_space").earned);
  assert.ok(!badge("business_space").earned);

  // Business space as owner -> business_space.
  const biz = await srv.raw("POST", "/api/spaces", { cookie: u.cookie, body: { mode: "business", name: "Usaha Pemain" } });
  assert.equal(biz.status, 201, JSON.stringify(biz.body));
  g = await cu.get("/api/gamification", { ledger });
  assert.ok(badge("business_space").earned);

  // Simulate a 7-day streak and an older 5-day run: current=7, longest=7, level Akar.
  for (let i = 1; i <= 6; i++) srv.db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, ?)").run(u.userId, shiftDays(today, -i));
  for (let i = 16; i <= 20; i++) srv.db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, ?)").run(u.userId, shiftDays(today, -i));
  g = await cu.get("/api/gamification", { ledger });
  assert.equal(g.body.streak, 7);
  assert.equal(g.body.longest_streak, 7);
  assert.deepEqual(g.body.level, { index: 2, name: "Akar", min_days: 7, next_days: 7 });
  assert.equal(g.body.next_level, "Daun");
  assert.ok(badge("streak_7").earned);
  assert.ok(!badge("streak_30").earned);
  assert.equal(g.body.summary.active_days, 12);

  // Break the current streak while an older 8-day run keeps the record; earned badges persist.
  for (let i = 33; i <= 40; i++) srv.db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, ?)").run(u.userId, shiftDays(today, -i));
  srv.db.prepare("DELETE FROM activity_days WHERE user_id = ? AND date IN (?, ?)").run(u.userId, today, shiftDays(today, -1));
  g = await cu.get("/api/gamification", { ledger }); // middleware re-adds today -> streak 1
  assert.equal(g.body.streak, 1);
  assert.equal(g.body.longest_streak, 8);
  assert.ok(badge("streak_7").earned);
});

test("import template + preview and receipt scan gating", async () => {
  const u = await srv.register("imp-u", "Pengimpor");
  const cu = srv.client(u);
  const ledger = u.personal;

  // CSV template.
  const tpl = await cu.get("/api/import/template?format=csv", { ledger });
  assert.equal(tpl.status, 200);
  assert.ok((tpl.headers.get("content-type") || "").includes("text/csv"));
  assert.ok((tpl.headers.get("content-disposition") || "").includes("bendahara-import-template.csv"));
  const csv = tpl.text;
  const lines = csv.trim().split("\n");
  assert.equal(lines[0], "date,kind,amount,account,category,note,tags");
  assert.equal(lines.length, 3);
  assert.equal(lines[1], "2026-01-15,expense,25000,,,Contoh pengeluaran,harian|kantor");
  assert.equal(lines[2], "2026-01-25,income,5000000,,,Contoh pemasukan,gaji|bulanan");

  const { accounts, categories } = await refs(u, ledger);
  const tunai = accounts.find((a) => a.name === "Tunai");
  const makan = categories.find((c) => c.name === "Makan & Minum" && !c.parent_id);
  const gaji = categories.find((c) => c.name === "Gaji" && !c.parent_id);
  const otherExp = categories.find((c) => c.system_key === "other_expense");
  const otherInc = categories.find((c) => c.system_key === "other_income");
  assert.ok(tunai && makan && gaji && otherExp && otherInc);

  // Preview the template itself.
  const previewTpl = await cu.post("/api/import/preview", undefined, { ledger, form: multipart("template.csv", csv) });
  assert.equal(previewTpl.status, 200, JSON.stringify(previewTpl.body));
  assert.deepEqual(previewTpl.body.summary, { total: 2, valid: 2, invalid: 0 });
  assert.equal(previewTpl.body.rows.length, 2);
  const r0 = previewTpl.body.rows[0];
  assert.equal(r0.row, 2);
  assert.equal(r0.valid, true);
  assert.equal(r0.error, null);
  assert.equal(r0.date, "2026-01-15");
  assert.equal(r0.kind, "expense");
  assert.equal(r0.amount, 25000);
  // Blank account/category in the template fall back to the default wallet and Lain-lain.
  assert.equal(r0.account, "");
  assert.equal(r0.category, "");
  assert.equal(r0.account_id, tunai.id);
  assert.equal(r0.category_id, otherExp.id);
  assert.deepEqual(r0.tags, ["harian", "kantor"]);
  assert.equal(r0.tags_text, "harian|kantor");
  const r1 = previewTpl.body.rows[1];
  assert.equal(r1.valid, true);
  assert.equal(r1.kind, "income");
  assert.equal(r1.amount, 5000000);
  assert.equal(r1.account_id, tunai.id);
  assert.equal(r1.category_id, otherInc.id);
  assert.ok(Array.isArray(previewTpl.body.accounts) && previewTpl.body.accounts.some((a) => a.id === tunai.id));
  assert.ok(Array.isArray(previewTpl.body.categories) && previewTpl.body.categories.some((c) => c.id === gaji.id));

  // Mixed valid/invalid CSV rows.
  const mixed = [
    "date,kind,amount,account,category,note,tags",
    '2026-02-01,expense,"25.000",Tunai,Makan & Minum,"Makan, siang",a;b',
    "2026-02-30,expense,1000,Tunai,Makan & Minum,,",
    "2026-02-01,transfer,1000,Tunai,,,",
    "2026-02-01,expense,25000.50,Tunai,Makan & Minum,,",
    "2026-02-01,expense,1000,Dompet Hantu,Makan & Minum,,",
    "2026-02-01,expense,1000,Tunai,Gaji,,",
    "2026-02-02,expense,1000,,,Tanpa nama,",
    "2026-02-03,expense,1000,Tunai,,,",
  ].join("\n") + "\n";
  const mixedRes = await cu.post("/api/import/preview", undefined, { ledger, form: multipart("campuran.csv", mixed) });
  assert.equal(mixedRes.status, 200, JSON.stringify(mixedRes.body));
  assert.deepEqual(mixedRes.body.summary, { total: 8, valid: 3, invalid: 5 });
  const rows = mixedRes.body.rows;
  assert.equal(rows[0].valid, true);
  assert.equal(rows[0].amount, 25000);
  assert.equal(rows[0].note, "Makan, siang");
  assert.deepEqual(rows[0].tags, ["a", "b"]);
  assert.equal(rows[1].valid, false);
  assert.match(rows[1].error, /tanggal.*YYYY-MM-DD/i);
  assert.equal(rows[2].valid, false);
  assert.match(rows[2].error, /jenis.*expense.*income/i);
  assert.equal(rows[3].valid, false);
  assert.match(rows[3].error, /nominal.*bilangan bulat/i);
  assert.equal(rows[4].valid, false);
  assert.match(rows[4].error, /Dompet/);
  assert.equal(rows[5].valid, false);
  assert.match(rows[5].error, /Kategori/);
  assert.equal(rows[6].valid, true);
  assert.equal(rows[6].account_id, tunai.id);
  assert.equal(rows[6].category_id, otherExp.id);
  assert.equal(rows[7].valid, true);
  assert.equal(rows[7].category_id, otherExp.id);
  assert.equal(rows[7].account_id, tunai.id);

  // Semicolon-delimited CSV with quoted tags.
  const semi = "date;kind;amount;account;category;note;tags\n2026-02-02;income;50000;;;\"Bonus\";\"x;y\"\n";
  const semiRes = await cu.post("/api/import/preview", undefined, { ledger, form: multipart("semi.csv", semi) });
  assert.equal(semiRes.status, 200, JSON.stringify(semiRes.body));
  assert.equal(semiRes.body.summary.valid, 1);
  assert.equal(semiRes.body.rows[0].kind, "income");
  assert.equal(semiRes.body.rows[0].note, "Bonus");
  assert.deepEqual(semiRes.body.rows[0].tags, ["x", "y"]);
  assert.equal(semiRes.body.rows[0].category_id, otherInc.id);

  // Missing required header.
  const missingHeader = await cu.post("/api/import/preview", undefined, { ledger, form: multipart("salah.csv", "date,kind\n2026-01-01,expense\n") });
  assert.equal(missingHeader.status, 400);
  assert.match(missingHeader.body.error, /amount/);

  // Row limit.
  const tooMany = ["date,kind,amount,account,category,note,tags"];
  for (let i = 0; i < 1001; i++) tooMany.push("2026-02-01,expense,1000,Tunai,Makan & Minum,,");
  const limitRes = await cu.post("/api/import/preview", undefined, { ledger, form: multipart("besar.csv", tooMany.join("\n") + "\n") });
  assert.equal(limitRes.status, 400);

  // Multipart without a file.
  const boundary = "----bd3nofile";
  const noFileForm = { body: new Uint8Array(Buffer.from("--" + boundary + "--\r\n")), type: "multipart/form-data; boundary=" + boundary };
  const noFile = await cu.post("/api/import/preview", undefined, { ledger, form: noFileForm });
  assert.equal(noFile.status, 400);

  // XLSX template + preview roundtrip.
  const xtpl = await cu.get("/api/import/template?format=xlsx", { ledger });
  assert.equal(xtpl.status, 200);
  assert.ok((xtpl.headers.get("content-type") || "").includes("spreadsheetml"));
  assert.ok((xtpl.headers.get("content-disposition") || "").includes("bendahara-import-template.xlsx"));
  assert.equal(xtpl.body[0], 0x50);
  assert.equal(xtpl.body[1], 0x4b);
  const xpreview = await cu.post("/api/import/preview", undefined, {
    ledger, form: multipart("template.xlsx", xtpl.body, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
  });
  assert.equal(xpreview.status, 200, JSON.stringify(xpreview.body));
  assert.deepEqual(xpreview.body.summary, { total: 2, valid: 2, invalid: 0 });
  assert.equal(xpreview.body.rows[0].amount, 25000);
  assert.equal(xpreview.body.rows[0].account_id, tunai.id);
  assert.equal(xpreview.body.rows[0].category_id, otherExp.id);
  assert.equal(xpreview.body.rows[1].kind, "income");
  assert.equal(xpreview.body.rows[1].amount, 5000000);
  assert.equal(xpreview.body.rows[1].category_id, otherInc.id);

  // Receipt scan without AI_API_KEY -> 503.
  const prevKey = process.env.AI_API_KEY;
  try {
    delete process.env.AI_API_KEY;
    const scan = await cu.post("/api/scan/receipt", undefined, { ledger, form: multipart("struk.jpg", fakeJpeg(), "image/jpeg") });
    assert.equal(scan.status, 503, JSON.stringify(scan.body));
    assert.equal(scan.body.code, "ai_not_configured");
    assert.equal(scan.body.error, "Scan struk butuh kunci AI di server (AI_API_KEY).");

    // With a key configured, a non-image upload is rejected before any upstream call.
    process.env.AI_API_KEY = "test-key-not-real";
    const badType = await cu.post("/api/scan/receipt", undefined, { ledger, form: multipart("catatan.txt", "bukan gambar", "text/plain") });
    assert.equal(badType.status, 415, JSON.stringify(badType.body));
    assert.equal(badType.body.code, "unsupported_type");

    const noKeyLeak = JSON.stringify(badType.body);
    assert.ok(!noKeyLeak.includes("test-key-not-real"));
  } finally {
    if (prevKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = prevKey;
  }
});
