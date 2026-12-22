// Server tests for reminders center and Web Push notifications (v3).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { nextDcaDate, daysBetween } from "../src/notifications/reminders.js";
import { buildPushPayload, buildTestPushPayload } from "../src/notifications/push-payload.js";
import { runReminderPush } from "../src/jobs/reminders.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = path.join(REPO_ROOT, "server", "src", "cli.js");
const TEST_PUBLIC_KEY = "test-vapid-public-key";
const TEST_PRIVATE_KEY = "test-vapid-private-key";

function shiftDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
function isoWeekday(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return w === 0 ? 7 : w;
}
function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}
function fakeKeys() {
  const p256dh = Buffer.alloc(65, 1);
  p256dh[0] = 4;
  return { keys: { p256dh: b64url(p256dh), auth: b64url(Buffer.alloc(16, 2)) } };
}

function makeFakePush() {
  const sent = [];
  const fail = new Map();
  return {
    enabled: true,
    sent,
    fail,
    async send(sub, payload) {
      const control = fail.get(sub.endpoint);
      if (control) {
        if (control.times != null) {
          control.times -= 1;
          if (control.times <= 0) fail.delete(sub.endpoint);
        }
        const err = new Error("push failed " + (control.statusCode || 500));
        if (control.statusCode) err.statusCode = control.statusCode;
        throw err;
      }
      sent.push({ endpoint: sub.endpoint, payload });
      return {};
    },
  };
}

async function startServer({ env = {}, push = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-notif-"));
  const web = path.join(dir, "web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<html>ok</html>");
  const cfg = loadConfig({
    DATA_DIR: dir, PORT: "0", BASE_PATH: "", RATES_ENABLED: "0", WEB_BUILD_DIR: web,
    LOG_LEVEL: "error", TZ: "Asia/Makassar",
    ...env,
  });
  const inst = createApp(cfg, { log: createLogger("error", () => {}), jobs: false, ...(push ? { pushSender: push } : {}) });
  const port = await inst.listen();
  const base = "http://127.0.0.1:" + port;
  let seq = 0;

  async function raw(method, p, opts = {}) {
    const { cookie, body, ledger, headers = {} } = opts;
    const h = { Accept: "application/json", ...headers };
    if (cookie) h.Cookie = cookie;
    if (ledger) h["X-Ledger-Id"] = ledger;
    let payload;
    if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    else if (method === "POST" || method === "PUT" || method === "PATCH") { h["Content-Type"] = "application/json"; payload = "{}"; }
    const r = await fetch(base + p, { method, headers: h, body: payload });
    const text = await r.text();
    let out = null;
    try { out = text ? JSON.parse(text) : null; } catch { out = text; }
    return { status: r.status, body: out, headers: r.headers };
  }

  async function register(prefix, name, extra = {}) {
    seq++;
    const email = prefix + "-" + seq + "-" + Math.random().toString(16).slice(2, 8) + "@example.com";
    const r = await raw("POST", "/api/auth/register", { body: { email, password: "password123", name, ...extra } });
    assert.equal(r.status, 201, "register failed: " + JSON.stringify(r.body));
    const setCookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
    const cookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
    const me = await raw("GET", "/api/me", { cookie });
    assert.equal(me.status, 200, "me failed: " + JSON.stringify(me.body));
    return { cookie, userId: r.body.user.id, email, name, personal: me.body.active_space_id, memberId: me.body.member.id, today: me.body.today };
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

  async function close() {
    await inst.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { ...inst, dir, base, raw, register, client, close };
}

async function pushOp(srv, user, ledgerId, entity, id, data, baseVersion = 0) {
  const r = await srv.raw("POST", "/api/sync/push", {
    cookie: user.cookie, ledger: ledgerId,
    body: { client_id: "test", ops: [{ op_id: randomUUID(), entity, id, op: "upsert", base_version: baseVersion, data }] },
  });
  assert.equal(r.status, 200, "push failed: " + JSON.stringify(r.body));
  assert.equal(r.body.results[0].status, "applied", "push rejected: " + JSON.stringify(r.body.results[0]));
  return r.body.results[0].row;
}

async function refs(srv, user, ledgerId) {
  const a = await srv.raw("GET", "/api/accounts?limit=500", { cookie: user.cookie, ledger: ledgerId });
  const c = await srv.raw("GET", "/api/categories?limit=500", { cookie: user.cookie, ledger: ledgerId });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(c.status, 200, JSON.stringify(c.body));
  return { accounts: a.body.items, categories: c.body.items };
}

async function makeCouple(srv, owner, joiner, name = "Ruang Uji") {
  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "couple", name } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.space.id;
  const inv = await srv.raw("POST", "/api/spaces/" + id + "/invites", { cookie: owner.cookie, body: { role: "member" } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const join = await srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: inv.body.code } });
  assert.equal(join.status, 200, JSON.stringify(join.body));
  return { id };
}

async function makeRecurring(srv, user, ledgerId, { name, amount, target, catId, accId, note = "", skipped = [] }) {
  const day = Number(target.slice(8, 10));
  return pushOp(srv, user, ledgerId, "recurring", randomUUID(), {
    name, kind: "expense", amount, account_id: accId, category_id: catId, member_id: null, note,
    freq: "monthly", interval: 1, day_of_month: day, weekday: null, month_of_year: null,
    start_date: target, end_date: null, remind_days: 3, skipped_dates: skipped, active: 1,
  });
}

async function subscribe(srv, user, ledgerId, endpoint, keys) {
  const r = await srv.raw("POST", "/api/notifications/subscribe", {
    cookie: user.cookie, ledger: ledgerId,
    headers: { "User-Agent": "BendaharaTest/1.0" },
    body: { endpoint, keys: keys || fakeKeys().keys },
  });
  return r;
}

test("reminders API: auth required, empty space returns an empty deterministic list", async () => {
  const srv = await startServer();
  try {
    const anon = await srv.raw("GET", "/api/reminders");
    assert.equal(anon.status, 401);
    const u = await srv.register("rempty", "Kosong");
    const c = srv.client(u);
    const r = await c.get("/api/reminders");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.items, []);
    assert.ok(!Number.isNaN(Date.parse(r.body.generated_at)));
    // No reminders table rows needed for other spaces; a foreign space header is rejected.
    const foreign = await c.get("/api/reminders", { ledger: "not-my-space" });
    assert.equal(foreign.status, 403);
  } finally {
    await srv.close();
  }
});

test("reminders API: bills, schedule, DCA, sorting, annotations and horizon", async () => {
  const srv = await startServer();
  try {
    const u = await srv.register("remix", "Rina");
    const c = srv.client(u);
    const today = u.today;
    const { accounts, categories } = await refs(srv, u, u.personal);
    const acc = accounts.find((x) => x.kind === "cash");
    const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);
    assert.ok(acc && cat);

    // Bills: one upcoming recurring (today+2) and one overdue (yesterday).
    const dueDate = shiftDays(today, 2);
    const rule = await makeRecurring(srv, u, u.personal, { name: "Internet Rumah", amount: 350000, target: dueDate, catId: cat.id, accId: acc.id, note: "Wifi" });
    const overdueDate = shiftDays(today, -1);
    const overdueRule = await makeRecurring(srv, u, u.personal, { name: "Listrik", amount: 500000, target: overdueDate, catId: cat.id, accId: acc.id });

    // Credit card bill due in a few days via a statement override.
    const day = Number(today.slice(8, 10));
    const S = day <= 28 ? Math.max(1, day - 1) : 1;
    const D = Math.min(31, day + 2);
    const card = await pushOp(srv, u, u.personal, "accounts", randomUUID(), {
      name: "Kartu BCA", kind: "credit_card", currency: "IDR", opening_balance: 0, opening_date: today,
      credit_limit: 5000000, statement_day: S, due_day: D, min_payment_pct: 10, min_payment_floor: 50000,
      note: "", sort: 1, archived: 0,
    });
    const periodEnd = day === 1 ? shiftDays(today.slice(0, 7) + "-01", -1) : shiftDays(today, -1);
    // cardBill finds the last close < today for the chosen statement_day; statement override keys on that.
    const lastClose = day === 1 ? (() => {
      const [y, m] = today.split("-").map(Number);
      const py = m === 1 ? y - 1 : y; const pm = m === 1 ? 12 : m - 1;
      return py + "-" + String(pm).padStart(2, "0") + "-" + String(S).padStart(2, "0");
    })() : today.slice(0, 7) + "-" + String(S).padStart(2, "0");
    const dueCard = (() => {
      // first date after lastClose with day D
      let [y, m] = lastClose.split("-").map(Number);
      for (let i = 0; i < 4; i++) {
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const dd = y + "-" + String(m).padStart(2, "0") + "-" + String(Math.min(D, last)).padStart(2, "0");
        if (dd > lastClose) return dd;
        m += 1; if (m === 13) { m = 1; y += 1; }
      }
      throw new Error("no due date");
    })();
    await pushOp(srv, u, u.personal, "card_statements", "cs:" + card.id + ":" + lastClose, {
      account_id: card.id, period_end: lastClose, amount: 425000, min_payment: 42500, due_date: dueCard,
    });
    void periodEnd;

    // Schedule: today+1 with time+PJ, today+2 (same date as bill), today+14 included; today+15 and yesterday excluded.
    const ev1 = await c.post("/api/schedule", {
      title: "Servis AC", date: shiftDays(today, 1), start_time: "09:00", end_time: "10:30",
      member_id: u.memberId, estimated_amount: 200000, note: "Villa A",
    });
    assert.equal(ev1.status, 201, JSON.stringify(ev1.body));
    const evSame = await c.post("/api/schedule", { title: "Makan siang", date: dueDate });
    assert.equal(evSame.status, 201, JSON.stringify(evSame.body));
    const evEdge = await c.post("/api/schedule", { title: "Batas 14 hari", date: shiftDays(today, 14) });
    assert.equal(evEdge.status, 201, JSON.stringify(evEdge.body));
    const evLate = await c.post("/api/schedule", { title: "Terlalu jauh", date: shiftDays(today, 15) });
    assert.equal(evLate.status, 201, JSON.stringify(evLate.body));
    const evPast = await c.post("/api/schedule", { title: "Sudah lewat", date: shiftDays(today, -1) });
    assert.equal(evPast.status, 201, JSON.stringify(evPast.body));

    // DCA: monthly due today+3, weekly due today+5, inactive excluded, today+15 excluded.
    const dcaMonthly = await c.post("/api/dca", {
      name: "DCA Saham", amount: 500000, frequency: "monthly", day_of_month: Number(shiftDays(today, 3).slice(8, 10)), note: "rutin",
    });
    assert.equal(dcaMonthly.status, 201, JSON.stringify(dcaMonthly.body));
    const dcaWeekly = await c.post("/api/dca", {
      name: "DCA Mingguan", amount: 100000, frequency: "weekly", weekday: isoWeekday(shiftDays(today, 5)),
    });
    assert.equal(dcaWeekly.status, 201, JSON.stringify(dcaWeekly.body));
    const dcaInactive = await c.post("/api/dca", { name: "Nonaktif", amount: 100000, frequency: "monthly", day_of_month: 1, active: false });
    assert.equal(dcaInactive.status, 201, JSON.stringify(dcaInactive.body));
    const dcaFar = await c.post("/api/dca", { name: "Jauh", amount: 100000, frequency: "weekly", weekday: isoWeekday(shiftDays(today, 15)) });
    assert.equal(dcaFar.status, 201, JSON.stringify(dcaFar.body));
    // Weekly from today+15 only wraps to today+15 (since weekday same as today) => outside horizon.
    assert.equal(dcaFar.status, 201);

    const r = await c.get("/api/reminders");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const items = r.body.items;
    const byId = new Map(items.map((x) => [x.id, x]));
    const expectedBillId = "bill:recurring:" + rule.id + ":" + dueDate;
    const overdueBillId = "bill:recurring:" + overdueRule.id + ":" + overdueDate;
    const cardId = "bill:card:" + card.id + ":" + dueCard;
    const ev1Id = "schedule:" + ev1.body.item.id + ":" + shiftDays(today, 1);
    const evSameId = "schedule:" + evSame.body.item.id + ":" + dueDate;
    const evEdgeId = "schedule:" + evEdge.body.item.id + ":" + shiftDays(today, 14);
    for (const id of [expectedBillId, overdueBillId, cardId, ev1Id, evSameId, evEdgeId]) {
      assert.ok(byId.has(id), "missing reminder " + id + " in " + JSON.stringify(items.map((x) => x.id)));
    }
    assert.ok(![...byId.keys()].some((id) => id.includes(evLate.body.item.id) || id.includes(evPast.body.item.id)));
    assert.ok(![...byId.keys()].some((id) => id.includes(dcaInactive.body.item.id)));
    const dcaMonthlyId = "dca:" + dcaMonthly.body.item.id + ":" + shiftDays(today, 3);
    const dcaWeeklyId = "dca:" + dcaWeekly.body.item.id + ":" + shiftDays(today, 5);
    assert.ok(byId.has(dcaMonthlyId));
    assert.ok(byId.has(dcaWeeklyId));
    assert.ok(!byId.has("dca:" + dcaFar.body.item.id + ":" + shiftDays(today, 15)));

    // Field content.
    const bill = byId.get(expectedBillId);
    assert.equal(bill.kind, "bill");
    assert.equal(bill.subtype, "recurring");
    assert.equal(bill.title, "Internet Rumah");
    assert.equal(bill.detail, "Wifi");
    assert.equal(bill.date, dueDate);
    assert.equal(bill.days_left, 2);
    assert.equal(bill.link, "/tagihan");
    assert.equal(bill.amount, 350000);
    assert.equal(bill.currency, "IDR");
    assert.equal(bill.status, "upcoming");
    assert.equal(bill.priority, 2);

    const overdue = byId.get(overdueBillId);
    assert.equal(overdue.days_left, -1);
    assert.equal(overdue.status, "overdue");
    assert.equal(overdue.priority, 0);

    const cardItem = byId.get(cardId);
    assert.equal(cardItem.kind, "bill");
    assert.equal(cardItem.subtype, "card");
    assert.equal(cardItem.title, "Kartu BCA");
    assert.equal(cardItem.amount, 425000);
    assert.equal(cardItem.date, dueCard);
    assert.equal(cardItem.days_left, daysBetween(today, dueCard));

    const ev = byId.get(ev1Id);
    assert.equal(ev.kind, "schedule");
    assert.equal(ev.title, "Servis AC");
    assert.equal(ev.detail, "Villa A");
    assert.equal(ev.start_time, "09:00");
    assert.equal(ev.end_time, "10:30");
    assert.equal(ev.member_id, u.memberId);
    assert.equal(ev.member_name, "Rina");
    assert.equal(ev.days_left, 1);
    assert.equal(ev.link, "/jadwal");
    assert.equal(ev.amount, undefined);
    assert.equal(ev.estimated_amount, 200000);

    const dca = byId.get(dcaMonthlyId);
    assert.equal(dca.kind, "dca");
    assert.equal(dca.title, "DCA Saham");
    assert.equal(dca.detail, "rutin");
    assert.equal(dca.amount, 500000);
    assert.equal(dca.currency, "IDR");
    assert.equal(dca.days_left, 3);
    assert.equal(dca.link, "/aset");
    assert.equal(dca.frequency, "monthly");
    const dcaW = byId.get(dcaWeeklyId);
    assert.equal(dcaW.date, shiftDays(today, 5));
    assert.equal(dcaW.days_left, 5);

    // Deterministic sort: date asc, then kind order (bill, approval, schedule, dca), then id.
    const KIND = { bill: 0, approval: 1, schedule: 2, dca: 3 };
    const cmp = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (KIND[a.kind] - KIND[b.kind]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const sortedIds = [...items].sort(cmp).map((x) => x.id);
    assert.deepEqual(items.map((x) => x.id), sortedIds, "items must be deterministically sorted");
    assert.equal(items[0].id, overdueBillId, "oldest overdue bill sorts first");
    const sameDate = items.filter((x) => x.date === dueDate);
    assert.ok(sameDate.findIndex((x) => x.kind === "bill") < sameDate.findIndex((x) => x.kind === "schedule"), "bill sorts before schedule on same date");

    // Same response twice (except generated_at) => deterministic.
    const r2 = await c.get("/api/reminders");
    assert.deepEqual(r2.body.items, items);
    for (const it of items) {
      assert.equal(typeof it.id, "string");
      assert.ok(["bill", "schedule", "dca", "approval"].includes(it.kind));
      assert.equal(typeof it.title, "string");
      assert.equal(typeof it.detail, "string");
      assert.match(it.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(typeof it.days_left, "number");
      assert.equal(typeof it.link, "string");
      assert.equal(typeof it.priority, "number");
    }
  } finally {
    await srv.close();
  }
});

test("reminders API: space isolation and private journal/info never leak", async () => {
  const srv = await startServer();
  try {
    const a = await srv.register("remiso-a", "Alpha");
    const b = await srv.register("remiso-b", "Beta");
    const ca = srv.client(a), cb = srv.client(b);
    const couple = await makeCouple(srv, a, b, "Rumah Alpha");
    const today = a.today;

    // Shared schedule in the couple space.
    const sEv = await ca.post("/api/schedule", { title: "Arisan", date: shiftDays(today, 1) }, { ledger: couple.id });
    assert.equal(sEv.status, 201, JSON.stringify(sEv.body));
    // Private journal + info by A; B must never see them (and reminders never include them).
    const jPriv = await ca.post("/api/journal", { title: "Rahasia A", body: "jangan bocor", visibility: "private" }, { ledger: couple.id });
    assert.equal(jPriv.status, 201, JSON.stringify(jPriv.body));
    const iPriv = await ca.post("/api/info", { title: "Kode Brankas A", content: "1234", visibility: "private" }, { ledger: couple.id });
    assert.equal(iPriv.status, 201, JSON.stringify(iPriv.body));

    // Couple schedule appears for both members, and only in the couple space.
    for (const [user, cl] of [[a, ca], [b, cb]]) {
      const r = await cl.get("/api/reminders", { ledger: couple.id });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(r.body.items.some((x) => x.id === "schedule:" + sEv.body.item.id + ":" + shiftDays(today, 1)));
      assert.ok(!JSON.stringify(r.body).includes("Rahasia A"));
      assert.ok(!JSON.stringify(r.body).includes("Kode Brankas A"));
      const personal = await cl.get("/api/reminders", { ledger: user.personal });
      assert.equal(personal.status, 200);
      assert.deepEqual(personal.body.items, [], "couple schedule must not leak into personal space");
    }
    // Foreign space header rejected for non-members, and B cannot ask for A's personal space.
    const foreign = await cb.get("/api/reminders", { ledger: a.personal });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.code, "not_member");
    // B's own schedule in B's personal space stays isolated from A.
    const sB = await cb.post("/api/schedule", { title: "Pribadi Beta", date: shiftDays(today, 2) }, { ledger: b.personal });
    assert.equal(sB.status, 201);
    const rA = await ca.get("/api/reminders", { ledger: couple.id });
    assert.ok(!JSON.stringify(rA.body).includes("Pribadi Beta"));
    const rB = await cb.get("/api/reminders", { ledger: b.personal });
    assert.deepEqual(rB.body.items.map((x) => x.title), ["Pribadi Beta"]);
  } finally {
    await srv.close();
  }
});

test("reminders API: pending approvals only for owners in business spaces, never own transactions", async () => {
  const srv = await startServer();
  try {
    const owner = await srv.register("rema-owner", "Pemilik");
    const manager = await srv.register("rema-mgr", "Manajer");
    const viewer = await srv.register("rema-view", "Pengamat");
    const co = srv.client(owner), cm = srv.client(manager), cv = srv.client(viewer);
    const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "business", name: "Usaha Uji" } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const bizId = created.body.space.id;
    for (const [user, role] of [[manager, "manager"], [viewer, "viewer"]]) {
      const inv = await srv.raw("POST", "/api/spaces/" + bizId + "/invites", { cookie: owner.cookie, body: { role } });
      assert.equal(inv.status, 201, JSON.stringify(inv.body));
      const join = await srv.raw("POST", "/api/spaces/join", { cookie: user.cookie, body: { code: inv.body.code } });
      assert.equal(join.status, 200, JSON.stringify(join.body));
    }
    const patch = await srv.raw("PATCH", "/api/spaces/" + bizId, { cookie: owner.cookie, body: { approval_required: true, approval_threshold: 0 } });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
    const { accounts, categories } = await refs(srv, owner, bizId);
    const acc = accounts.find((x) => x.kind === "cash");
    const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);
    const today = owner.today;

    const txPending = await pushOp(srv, manager, bizId, "transactions", randomUUID(), {
      kind: "expense", date: today, account_id: acc.id, category_id: cat.id, amount: 150000, note: "Beli semen",
    });
    assert.equal(txPending.approval_status, "pending");
    const txOwner = await pushOp(srv, owner, bizId, "transactions", randomUUID(), {
      kind: "expense", date: today, account_id: acc.id, category_id: cat.id, amount: 90000, note: "Transaksi owner",
    });
    assert.equal(txOwner.approval_status, "approved");
    // Force the owner's own transaction to pending: it still must NOT appear for the owner.
    srv.db.prepare("UPDATE transactions SET approval_status = 'pending', approved_by = NULL, approved_at = NULL WHERE id = ?").run(txOwner.id);

    const rOwner = await co.get("/api/reminders", { ledger: bizId });
    assert.equal(rOwner.status, 200, JSON.stringify(rOwner.body));
    const ap = rOwner.body.items.filter((x) => x.kind === "approval");
    assert.equal(ap.length, 1, JSON.stringify(rOwner.body.items));
    const item = ap[0];
    assert.equal(item.id, "approval:tx:" + txPending.id);
    assert.equal(item.subtype, "transaction");
    assert.equal(item.title, "Beli semen");
    assert.equal(item.detail, acc.name);
    assert.equal(item.amount, 150000);
    assert.equal(item.currency, "IDR");
    assert.equal(item.link, "/persetujuan");
    assert.equal(item.date, today);
    assert.equal(item.days_left, 0);
    assert.equal(item.member_name, "Manajer");
    assert.equal(item.category_name, cat.name);
    assert.equal(item.priority, 1);
    assert.ok(!rOwner.body.items.some((x) => x.id === "approval:tx:" + txOwner.id));

    // Manager and viewer cannot approve => no approval reminders, even though they can list approvals.
    for (const cl of [cm, cv]) {
      const r = await cl.get("/api/reminders", { ledger: bizId });
      assert.equal(r.status, 200);
      assert.equal(r.body.items.filter((x) => x.kind === "approval").length, 0);
    }
    // Personal space never carries the business approval.
    const rPersonal = await co.get("/api/reminders", { ledger: owner.personal });
    assert.equal(rPersonal.body.items.filter((x) => x.kind === "approval").length, 0);

    // Once approved the reminder disappears.
    const approve = await co.post("/api/approvals/" + txPending.id + "/approve", undefined, { ledger: bizId });
    assert.equal(approve.status, 200, JSON.stringify(approve.body));
    const after = await co.get("/api/reminders", { ledger: bizId });
    assert.equal(after.body.items.filter((x) => x.kind === "approval").length, 0);
  } finally {
    await srv.close();
  }
});

test("reminders DCA helper: monthly clamping and weekly weekdays", () => {
  assert.equal(nextDcaDate({ frequency: "monthly", day_of_month: 31 }, "2026-01-31"), "2026-01-31");
  assert.equal(nextDcaDate({ frequency: "monthly", day_of_month: 31 }, "2026-02-01"), "2026-02-28");
  assert.equal(nextDcaDate({ frequency: "monthly", day_of_month: 5 }, "2026-02-06"), "2026-03-05");
  assert.equal(nextDcaDate({ frequency: "weekly", weekday: 1 }, "2026-12-19"), "2026-12-21"); // Sat -> Mon
  assert.equal(nextDcaDate({ frequency: "weekly", weekday: 6 }, "2026-12-19"), "2026-12-19"); // same day
  assert.equal(nextDcaDate({ frequency: "weekly", weekday: 7 }, "2026-12-19"), "2026-12-20");
});

test("notifications: disabled push config degrades gracefully and partial keys stay off", async () => {
  assert.equal(loadConfig({ VAPID_PUBLIC_KEY: "only-public" }).pushEnabled, false);
  assert.equal(loadConfig({ VAPID_PRIVATE_KEY: "only-private" }).pushEnabled, false);
  assert.equal(loadConfig({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" }).pushEnabled, true);
  assert.equal(loadConfig({}).vapidSubject, "mailto:admin@example.invalid");
  const srv = await startServer();
  try {
    const u = await srv.register("pushoff", "Off");
    const c = srv.client(u);
    const cfg = await c.get("/api/notifications/config");
    assert.equal(cfg.status, 200, JSON.stringify(cfg.body));
    assert.deepEqual(cfg.body, { push_enabled: false, public_key: null });
    // Reminders still work without push.
    const rem = await c.get("/api/reminders");
    assert.equal(rem.status, 200);
    const testPush = await c.post("/api/notifications/test", {});
    assert.equal(testPush.status, 503);
    assert.equal(testPush.body.code, "push_not_configured");
    // Direct sender fail-closed when disabled.
    await assert.rejects(() => srv.app.push.send({ endpoint: "https://push.example/x" }, buildTestPushPayload("id")), (e) => e.code === "push_not_configured");
  } finally {
    await srv.close();
  }
});

test("notifications: subscribe validation, upsert, unsubscribe and config with push enabled", async () => {
  const srv = await startServer({ env: { VAPID_PUBLIC_KEY: TEST_PUBLIC_KEY, VAPID_PRIVATE_KEY: TEST_PRIVATE_KEY }, push: makeFakePush() });
  try {
    const u = await srv.register("pushsub", "Langganan");
    const other = await srv.register("pushsub2", "Lain");
    const c = srv.client(u);
    const cfg = await c.get("/api/notifications/config");
    assert.equal(cfg.status, 200);
    assert.deepEqual(cfg.body, { push_enabled: true, public_key: TEST_PUBLIC_KEY });
    const endpoint = "https://push.example.test/endpoint/" + randomUUID();
    const { keys } = fakeKeys();

    // Validation failures.
    const bad = [
      {},
      { endpoint: "http://push.example.test/x", keys },
      { endpoint: "not a url", keys },
      { endpoint, keys: { p256dh: keys.p256dh } },
      { endpoint, keys: { p256dh: "short", auth: keys.auth } },
      { endpoint, keys: { p256dh: keys.p256dh, auth: b64url(Buffer.alloc(8, 3)) } },
      { endpoint, keys: { p256dh: b64url(Buffer.alloc(65, 1)), auth: keys.auth } },
    ];
    for (const body of bad) {
      const r = await srv.raw("POST", "/api/notifications/subscribe", { cookie: u.cookie, ledger: u.personal, body });
      assert.equal(r.status, 400, "expected 400 for " + JSON.stringify(body));
      assert.equal(r.body.code, "bad_request");
    }
    const arrBody = await srv.raw("POST", "/api/notifications/subscribe", { cookie: u.cookie, ledger: u.personal, body: [] });
    assert.equal(arrBody.status, 400);
    assert.equal((await srv.raw("POST", "/api/notifications/subscribe", { body: { endpoint, keys } })).status, 401);

    // Valid subscribe.
    const sub = await subscribe(srv, u, u.personal, endpoint, keys);
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    assert.equal(sub.body.ok, true);
    assert.equal(typeof sub.body.id, "string");
    assert.ok(!JSON.stringify(sub.body).includes(keys.p256dh));
    assert.ok(!JSON.stringify(sub.body).includes(keys.auth));
    const row = srv.db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ?").get(u.userId);
    assert.equal(row.endpoint, endpoint);
    assert.equal(row.ledger_id, u.personal);
    assert.equal(row.p256dh, keys.p256dh);
    assert.equal(row.auth, keys.auth);
    assert.equal(row.user_agent, "BendaharaTest/1.0");
    assert.ok(row.created_at);
    assert.equal(row.last_used_at, null);

    // Upsert same (user, endpoint): same row id, new keys + space, no duplicate.
    const keys2 = fakeKeys().keys;
    const couple = await makeCouple(srv, u, other, "Pasangan");
    const sub2 = await subscribe(srv, u, couple.id, endpoint, keys2);
    assert.equal(sub2.status, 200);
    assert.equal(sub2.body.id, sub.body.id);
    const rows = srv.db.prepare("SELECT * FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").all(u.userId, endpoint);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].p256dh, keys2.p256dh);
    assert.equal(rows[0].ledger_id, couple.id);

    // Same endpoint can belong to another user; unsubscribe only removes the caller's row.
    const otherSub = await subscribe(srv, other, other.personal, endpoint, keys);
    assert.equal(otherSub.status, 200);
    const un1 = await c.post("/api/notifications/unsubscribe", { endpoint });
    assert.equal(un1.status, 200, JSON.stringify(un1.body));
    assert.equal(un1.body.removed, 1);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(u.userId).n, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(other.userId).n, 1);
    const un2 = await c.post("/api/notifications/unsubscribe", { endpoint });
    assert.equal(un2.status, 200);
    assert.equal(un2.body.removed, 0);
    assert.equal((await c.post("/api/notifications/unsubscribe", { endpoint: "" })).status, 400);
    assert.equal((await srv.raw("POST", "/api/notifications/unsubscribe", { body: { endpoint } })).status, 401);
  } finally {
    await srv.close();
  }
});

test("notifications: test push sends to current space, localizes, rate-limits and prunes gone subscriptions", async () => {
  const push = makeFakePush();
  const srv = await startServer({ env: { VAPID_PUBLIC_KEY: TEST_PUBLIC_KEY, VAPID_PRIVATE_KEY: TEST_PRIVATE_KEY }, push });
  try {
    const u = await srv.register("pushtest", "Uji");
    const c = srv.client(u);
    const noSub = await c.post("/api/notifications/test", {});
    assert.equal(noSub.status, 400);
    assert.equal(noSub.body.code, "no_subscriptions");

    const ep1 = "https://push.example.test/a/" + randomUUID();
    const ep2 = "https://push.example.test/b/" + randomUUID();
    assert.equal((await subscribe(srv, u, u.personal, ep1)).status, 200);
    assert.equal((await subscribe(srv, u, u.personal, ep2)).status, 200);
    const test = await c.post("/api/notifications/test", {});
    assert.equal(test.status, 200, JSON.stringify(test.body));
    assert.deepEqual(test.body, { ok: true, sent: 2, failed: 0, pruned: 0 });
    assert.equal(push.sent.length, 2);
    const expectedId = buildTestPushPayload("id");
    assert.deepEqual(push.sent[0].payload, expectedId);
    assert.deepEqual(Object.keys(push.sent[0].payload).sort(), ["body", "tag", "title", "url"]);
    assert.equal(expectedId.url, "/pengingat");
    const touched = srv.db.prepare("SELECT last_used_at FROM push_subscriptions WHERE user_id = ?").all(u.userId);
    assert.ok(touched.every((r) => !!r.last_used_at));

    // Rate limited within 60s for the same user.
    const limited = await c.post("/api/notifications/test", {});
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, "rate_limited");

    // English ledger: test push payload is English.
    srv.db.prepare("UPDATE settings SET value = ? WHERE ledger_id = ? AND id = 'L:language'").run(JSON.stringify("en"), u.personal);
    srv.app.limiter.reset();
    push.sent.length = 0;
    const en = await c.post("/api/notifications/test", {});
    assert.equal(en.status, 200);
    assert.equal(push.sent[0].payload.title, "Bendahara v3 test");
    assert.equal(push.sent[0].payload.url, "/pengingat");
    assert.ok(push.sent[0].payload.body.includes("Test notification"));

    // Gone subscription (410) is pruned while healthy one still gets the push.
    srv.app.limiter.reset();
    push.sent.length = 0;
    push.fail.set(ep1, { statusCode: 410, times: 1 });
    const gone = await c.post("/api/notifications/test", {});
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.deepEqual(gone.body, { ok: true, sent: 1, failed: 0, pruned: 1 });
    assert.equal(push.sent.length, 1);
    assert.equal(push.sent[0].endpoint, ep2);
    const left = srv.db.prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ?").all(u.userId);
    assert.deepEqual(left.map((r) => r.endpoint), [ep2]);

    // Only gone subscriptions left => sent 0, pruned 1, ok false.
    srv.app.limiter.reset();
    push.fail.set(ep2, { statusCode: 404, times: 1 });
    const gone2 = await c.post("/api/notifications/test", {});
    assert.equal(gone2.status, 200, JSON.stringify(gone2.body));
    assert.deepEqual(gone2.body, { ok: false, sent: 0, failed: 0, pruned: 1 });
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(u.userId).n, 0);
  } finally {
    await srv.close();
  }
});

test("push job: builds localized payloads, dedupes deliveries, respects 2-day horizon and prunes gone subs", async () => {
  const push = makeFakePush();
  const srv = await startServer({ env: { VAPID_PUBLIC_KEY: TEST_PUBLIC_KEY, VAPID_PRIVATE_KEY: TEST_PRIVATE_KEY }, push });
  try {
    const u = await srv.register("job-a", "Andi");
    const c = srv.client(u);
    const today = u.today;
    const ep = "https://push.example.test/job/" + randomUUID();
    assert.equal((await subscribe(srv, u, u.personal, ep)).status, 200);
    const { accounts, categories } = await refs(srv, u, u.personal);
    const acc = accounts.find((x) => x.kind === "cash");
    const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);

    const billDate = shiftDays(today, 1);
    const rule = await makeRecurring(srv, u, u.personal, { name: "Internet", amount: 300000, target: billDate, catId: cat.id, accId: acc.id });
    const ev = await c.post("/api/schedule", { title: "Rapat", date: shiftDays(today, 2), start_time: "09:00", member_id: u.memberId });
    assert.equal(ev.status, 201);
    const dca = await c.post("/api/dca", { name: "DCA Bulanan", amount: 500000, frequency: "monthly", day_of_month: Number(shiftDays(today, 2).slice(8, 10)) });
    assert.equal(dca.status, 201);
    // Beyond the 2-day push horizon: must not push (only shows in in-app reminders).
    const farEv = await c.post("/api/schedule", { title: "Jauh", date: shiftDays(today, 10) });
    assert.equal(farEv.status, 201);

    const stats = await runReminderPush(srv.app);
    assert.equal(stats.skipped, null);
    assert.equal(stats.sent, 3, JSON.stringify(stats));
    assert.equal(stats.delivered, 3);
    assert.equal(stats.deduped, 0);
    assert.equal(stats.failed, 0);
    assert.equal(stats.pruned, 0);
    assert.equal(push.sent.length, 3);

    const payloads = push.sent.map((s) => s.payload);
    const billPayload = payloads.find((p) => p.url === "/tagihan");
    assert.ok(billPayload, JSON.stringify(payloads));
    assert.equal(billPayload.title, "Pengingat tagihan: Internet");
    assert.ok(billPayload.body.includes("Rp") && billPayload.body.includes("300.000"));
    assert.ok(billPayload.body.includes("jatuh tempo dalam 1 hari"));
    assert.equal(billPayload.tag, "bd-bill:recurring:" + rule.id + ":" + billDate);
    const evPayload = payloads.find((p) => p.url === "/jadwal");
    assert.ok(evPayload);
    assert.equal(evPayload.title, "Agenda mendatang");
    assert.ok(evPayload.body.includes("Rapat") && evPayload.body.includes("09:00") && evPayload.body.includes("dalam 2 hari") && evPayload.body.includes("Andi"));
    assert.equal(evPayload.tag, "bd-schedule:" + ev.body.item.id + ":" + shiftDays(today, 2));
    const dcaPayload = payloads.find((p) => p.url === "/aset");
    assert.ok(dcaPayload);
    assert.equal(dcaPayload.title, "Rencana DCA");
    assert.ok(dcaPayload.body.includes("DCA Bulanan") && dcaPayload.body.includes("Rp") && dcaPayload.body.includes("dalam 2 hari"));
    assert.ok(payloads.every((p) => ["title", "body", "url", "tag"].every((k) => typeof p[k] === "string")));
    assert.ok(!payloads.some((p) => p.body.includes("Jauh")));

    const deliveries = srv.db.prepare("SELECT * FROM push_deliveries WHERE user_id = ? ORDER BY dedupe_key").all(u.userId);
    assert.equal(deliveries.length, 3);
    assert.ok(deliveries.some((d) => d.dedupe_key === u.personal + ":bill:recurring:" + rule.id + ":" + billDate));
    assert.ok(srv.db.prepare("SELECT last_used_at FROM push_subscriptions WHERE user_id = ?").get(u.userId).last_used_at);

    // Second run: same reminders are deduped, nothing sent.
    push.sent.length = 0;
    const again = await runReminderPush(srv.app);
    assert.equal(again.sent, 0);
    assert.equal(again.delivered, 0);
    assert.equal(again.deduped, 3);
    assert.equal(push.sent.length, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE user_id = ?").get(u.userId).n, 3);

    // English space: localized payload uses "tomorrow"/"Upcoming schedule".
    const en = await srv.register("job-en", "English");
    const ce = srv.client(en);
    const cu = await makeCouple(srv, en, u, "English Space");
    void cu;
    const epEn = "https://push.example.test/job-en/" + randomUUID();
    assert.equal((await subscribe(srv, en, en.personal, epEn)).status, 200);
    srv.db.prepare("UPDATE settings SET value = ? WHERE ledger_id = ? AND id = 'L:language'").run(JSON.stringify("en"), en.personal);
    const enEv = await ce.post("/api/schedule", { title: "Dinner", date: shiftDays(today, 1) }, { ledger: en.personal });
    assert.equal(enEv.status, 201);
    push.sent.length = 0;
    const enStats = await runReminderPush(srv.app);
    assert.equal(enStats.sent, 1, JSON.stringify(enStats));
    assert.equal(push.sent[0].endpoint, epEn);
    assert.equal(push.sent[0].payload.title, "Upcoming schedule");
    assert.ok(push.sent[0].payload.body.includes("Dinner") && push.sent[0].payload.body.includes("tomorrow"));

    // Gone subscription (410) is pruned; delivery recorded only on success.
    const gone = await srv.register("job-gone", "Gone");
    const cg = srv.client(gone);
    const epGone = "https://push.example.test/gone/" + randomUUID();
    assert.equal((await subscribe(srv, gone, gone.personal, epGone)).status, 200);
    const failedEv = await cg.post("/api/schedule", { title: "Gone event", date: shiftDays(today, 1) });
    assert.equal(failedEv.status, 201);
    push.fail.set(epGone, { statusCode: 410, times: 1 });
    push.sent.length = 0;
    const gStats = await runReminderPush(srv.app);
    assert.equal(gStats.pruned, 1);
    assert.equal(gStats.sent, 0);
    assert.equal(gStats.delivered, 0);
    assert.equal(gStats.failed, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(gone.userId).n, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE user_id = ?").get(gone.userId).n, 0);

    // Transient failure: not recorded, retried next run, then delivered once.
    const flaky = await srv.register("job-flaky", "Flaky");
    const cf = srv.client(flaky);
    const epFlaky = "https://push.example.test/flaky/" + randomUUID();
    assert.equal((await subscribe(srv, flaky, flaky.personal, epFlaky)).status, 200);
    const fEv = await cf.post("/api/schedule", { title: "Flaky event", date: shiftDays(today, 1) });
    assert.equal(fEv.status, 201);
    push.fail.set(epFlaky, { statusCode: 500, times: 1 });
    push.sent.length = 0;
    const f1 = await runReminderPush(srv.app);
    assert.equal(f1.sent, 0);
    assert.equal(f1.failed, 1);
    assert.equal(f1.delivered, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE user_id = ?").get(flaky.userId).n, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(flaky.userId).n, 1);
    push.sent.length = 0;
    const f2 = await runReminderPush(srv.app);
    assert.equal(f2.sent, 1);
    assert.equal(f2.delivered, 1);
    assert.equal(push.sent[0].endpoint, epFlaky);
    const f3 = await runReminderPush(srv.app);
    assert.equal(f3.sent, 0);
    assert.ok(f3.deduped >= 1);
  } finally {
    await srv.close();
  }
});

test("push job: pending approvals notify the approving owner once, not managers", async () => {
  const push = makeFakePush();
  const srv = await startServer({ env: { VAPID_PUBLIC_KEY: TEST_PUBLIC_KEY, VAPID_PRIVATE_KEY: TEST_PRIVATE_KEY }, push });
  try {
    const owner = await srv.register("jap-owner", "Owner");
    const manager = await srv.register("jap-mgr", "Manager");
    const co = srv.client(owner), cm = srv.client(manager);
    const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "business", name: "Usaha" } });
    assert.equal(created.status, 201);
    const bizId = created.body.space.id;
    const inv = await srv.raw("POST", "/api/spaces/" + bizId + "/invites", { cookie: owner.cookie, body: { role: "manager" } });
    assert.equal(inv.status, 201);
    assert.equal((await srv.raw("POST", "/api/spaces/join", { cookie: manager.cookie, body: { code: inv.body.code } })).status, 200);
    assert.equal((await srv.raw("PATCH", "/api/spaces/" + bizId, { cookie: owner.cookie, body: { approval_required: true, approval_threshold: 0 } })).status, 200);

    const epOwner = "https://push.example.test/owner/" + randomUUID();
    const epMgr = "https://push.example.test/mgr/" + randomUUID();
    assert.equal((await subscribe(srv, owner, bizId, epOwner)).status, 200);
    assert.equal((await subscribe(srv, manager, bizId, epMgr)).status, 200);

    const { accounts, categories } = await refs(srv, owner, bizId);
    const acc = accounts.find((x) => x.kind === "cash");
    const cat = categories.find((x) => x.kind === "expense" && !x.parent_id);
    const today = owner.today;
    const tx = await pushOp(srv, manager, bizId, "transactions", randomUUID(), {
      kind: "expense", date: today, account_id: acc.id, category_id: cat.id, amount: 275000, note: "Beli cat",
    });
    assert.equal(tx.approval_status, "pending");

    push.sent.length = 0;
    const s1 = await runReminderPush(srv.app);
    assert.equal(s1.sent, 1, JSON.stringify(s1));
    assert.equal(push.sent[0].endpoint, epOwner);
    const p = push.sent[0].payload;
    assert.equal(p.url, "/persetujuan");
    assert.equal(p.tag, "bd-approval:tx:" + tx.id);
    assert.equal(p.title, "Transaksi menunggu persetujuan");
    assert.ok(p.body.includes("Beli cat") && p.body.includes("275.000") && p.body.includes("menunggu persetujuan"));

    push.sent.length = 0;
    const s2 = await runReminderPush(srv.app);
    assert.equal(s2.sent, 0);
    assert.equal(s2.deduped, 1);
    assert.equal(push.sent.length, 0);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE user_id = ?").get(manager.userId).n, 0);
  } finally {
    await srv.close();
  }
});

test("CLI vapid-keys prints a fresh key pair without touching .env", () => {
  const run = () => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, "vapid-keys"], {
    cwd: REPO_ROOT, encoding: "utf8", timeout: 20000,
    env: { ...process.env, VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" },
  });
  const a = run();
  assert.equal(a.status, 0, a.stderr);
  const lines = a.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 3);
  const pub = lines[0].replace(/^VAPID_PUBLIC_KEY=/, "");
  const priv = lines[1].replace(/^VAPID_PRIVATE_KEY=/, "");
  assert.match(pub, /^[A-Za-z0-9_-]{87}$/);
  assert.match(priv, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(lines[2], "VAPID_SUBJECT=mailto:admin@example.invalid");
  const envPath = path.join(REPO_ROOT, ".env");
  const before = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : null;
  const b = run();
  assert.equal(b.status, 0, b.stderr);
  const after = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : null;
  assert.equal(after, before, ".env must not be modified by vapid-keys");
  const pub2 = b.stdout.split(/\r?\n/)[0].replace(/^VAPID_PUBLIC_KEY=/, "");
  assert.notEqual(pub, pub2, "each run generates a fresh key pair");
});

test("payload builder: pure shapes for all kinds", () => {
  const bill = buildPushPayload({
    id: "bill:loan:abc:3:2026-12-20", kind: "bill", subtype: "loan", title: "Bank", detail: "", days_left: -2,
    link: "/tagihan", amount: 1000000, currency: "IDR",
  }, "en");
  assert.equal(bill.title, "Loan installment: Bank");
  assert.ok(bill.body.includes("overdue by 2 days"));
  assert.equal(bill.url, "/tagihan");
  assert.equal(bill.tag, "bd-bill:loan:abc:3:2026-12-20");

  const approval = buildPushPayload({
    id: "approval:tx:xyz", kind: "approval", subtype: "transaction", title: "", detail: "", days_left: -5,
    link: "/persetujuan", amount: 5000, currency: "IDR",
  }, "id");
  assert.equal(approval.title, "Transaksi menunggu persetujuan");
  assert.ok(approval.body.includes("Transaksi") && approval.body.includes("Rp"));
  assert.equal(approval.url, "/persetujuan");

  const longId = "bill:recurring:" + "x".repeat(200) + ":2026-12-20";
  const long = buildPushPayload({ id: longId, kind: "bill", subtype: "recurring", title: "X", days_left: 0, link: "/tagihan", amount: 1, currency: "IDR" }, "id");
  assert.ok(long.tag.length <= 128);

  const testId = buildTestPushPayload("id");
  assert.deepEqual(Object.keys(testId).sort(), ["body", "tag", "title", "url"]);
  assert.equal(testId.url, "/pengingat");
});
