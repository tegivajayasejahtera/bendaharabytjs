// Self-contained integration tests for account lifecycle: password change, sessions, deletion, admin flag, CLI.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { openDb } from "../src/db/db.js";
import { hashSecret, verifySecret, createSession } from "../src/v3/auth.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const CLI = path.join(REPO_ROOT, "server", "src", "cli.js");

let srv;

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-accounts-"));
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
    return { status: r.status, body: out, headers: r.headers };
  }

  let seq = 0;
  async function register(prefix, name) {
    seq++;
    const email = prefix + "-" + seq + "-" + Math.random().toString(16).slice(2, 8) + "@example.com";
    const r = await raw("POST", "/api/auth/register", { body: { email, password: "password123", name } });
    assert.equal(r.status, 201, "register failed: " + JSON.stringify(r.body));
    const cookie = cookieOf(r);
    const me = await raw("GET", "/api/me", { cookie });
    assert.equal(me.status, 200, "me failed: " + JSON.stringify(me.body));
    return { cookie, userId: r.body.user.id, email, name, personal: me.body.active_space_id };
  }

  async function close() { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  return { ...inst, dir, base, raw, register, close };
}

function cookieOf(r) {
  const sc = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
  return sc.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}
function setCookies(r) {
  return (typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""]).join("; ");
}
async function login(email, password, ua = "test-agent") {
  return srv.raw("POST", "/api/auth/login", { body: { email, password }, headers: { "User-Agent": ua } });
}
async function loginCookie(email, password, ua = "test-agent") {
  const r = await login(email, password, ua);
  assert.equal(r.status, 200, "login failed: " + JSON.stringify(r.body));
  return cookieOf(r);
}

before(async () => { srv = await startServer(); });
after(async () => { if (srv) await srv.close(); });

// ---------- seeding helpers ----------
function ledgerTables() {
  const names = srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  return names.filter((name) => name !== "ledgers" && srv.db.prepare("PRAGMA table_info(\"" + name + "\")").all().some((c) => c.name === "ledger_id"));
}
function assertLedgerGone(ledgerId, label) {
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM ledgers WHERE id = ?").get(ledgerId).n, 0, label + ": ledger row still exists");
  for (const table of ledgerTables()) {
    const n = srv.db.prepare("SELECT COUNT(*) AS n FROM \"" + table + "\" WHERE ledger_id = ?").get(ledgerId).n;
    assert.equal(n, 0, label + ": " + table + " still has " + n + " rows");
  }
}
function memberIdOf(ledgerId, userId) {
  return srv.db.prepare("SELECT id FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(ledgerId, userId).id;
}
function sessionIdOf(userId) {
  return srv.db.prepare("SELECT id FROM sessions WHERE user_id = ? ORDER BY created_at LIMIT 1").get(userId).id;
}
/** Insert at least one row in every ledger-scoped table (including v3/v2 feature tables). */
function seedLedgerData(ledgerId, memberId, { sessionId = null } = {}) {
  const db = srv.db;
  const p = "s" + Math.random().toString(16).slice(2, 10);
  const now = new Date().toISOString();
  const acct = db.prepare("SELECT id FROM accounts WHERE ledger_id = ? LIMIT 1").get(ledgerId).id;
  const cat = db.prepare("SELECT id FROM categories WHERE ledger_id = ? AND kind = 'expense' LIMIT 1").get(ledgerId).id;
  const txId = p + "-tx";
  const invId = p + "-inv";
  const ins = (/** @type {string} */ sql, ...args) => db.prepare(sql).run(...args);
  ins("INSERT INTO tags (id, ledger_id, name, version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)", p + "-tag", ledgerId, p + " Tag", now, now);
  ins("INSERT INTO transactions (id, ledger_id, kind, date, account_id, category_id, amount, currency, base_amount, member_id, note, version, created_at, updated_at) VALUES (?, ?, 'expense', '2026-01-15', ?, ?, 1000, 'IDR', 1000, ?, 'seed', 1, ?, ?)", txId, ledgerId, acct, cat, memberId, now, now);
  ins("INSERT INTO receipts (id, ledger_id, tx_id, mime, bytes, width, height, sha256, version, created_at, updated_at) VALUES (?, ?, ?, 'image/jpeg', 10, 1, 1, 'abc', 1, ?, ?)", p + "-rcpt", ledgerId, txId, now, now);
  ins("INSERT INTO budgets (id, ledger_id, category_id, month, amount, version, created_at, updated_at) VALUES (?, ?, ?, '2026-01', 50000, 1, ?, ?)", p + "-bud", ledgerId, cat, now, now);
  ins("INSERT INTO recurring (id, ledger_id, name, kind, amount, account_id, category_id, freq, start_date, version, created_at, updated_at) VALUES (?, ?, 'Rec', 'expense', 1000, ?, ?, 'monthly', '2026-01-01', 1, ?, ?)", p + "-rec", ledgerId, acct, cat, now, now);
  ins("INSERT INTO goals (id, ledger_id, name, target_amount, version, created_at, updated_at) VALUES (?, ?, 'Goal', 100000, 1, ?, ?)", p + "-goal", ledgerId, now, now);
  ins("INSERT INTO loans (id, ledger_id, account_id, direction, counterparty, principal, term_months, due_day, start_date, version, created_at, updated_at) VALUES (?, ?, ?, 'payable', 'Bank', 500000, 12, 1, '2026-01-01', 1, ?, ?)", p + "-loan", ledgerId, acct, now, now);
  ins("INSERT INTO card_statements (id, ledger_id, account_id, period_end, amount, due_date, version, created_at, updated_at) VALUES (?, ?, ?, '2026-01-31', 10000, '2026-02-10', 1, ?, ?)", p + "-stmt", ledgerId, acct, now, now);
  ins("INSERT INTO settings (id, ledger_id, key, value, version, created_at, updated_at) VALUES (?, ?, 'seed_key', '\"v\"', 1, ?, ?)", p + "-set", ledgerId, now, now);
  ins("INSERT INTO currency_rates (ledger_id, date, code, rate, source, fetched_at) VALUES (?, '2026-01-01', 'USD', 16000, 'manual', ?)", ledgerId, now);
  ins("INSERT INTO change_log (ledger_id, entity, row_id, op, member_id, at) VALUES (?, 'transactions', ?, 'upsert', ?, ?)", ledgerId, txId, memberId, now);
  ins("INSERT INTO applied_ops (op_id, ledger_id, member_id, entity, row_id, status, result, at) VALUES (?, ?, ?, 'transactions', ?, 'applied', '{}', ?)", p + "-op", ledgerId, memberId, txId, now);
  ins("INSERT INTO activities (id, ledger_id, kind, action, summary, version, created_at, updated_at) VALUES (?, ?, 'transactions', 'created', 'seed', 1, ?, ?)", p + "-act", ledgerId, now, now);
  ins("INSERT INTO invites (id, ledger_id, code, role, created_by, created_at, expires_at) VALUES (?, ?, ?, 'member', ?, ?, ?)", p + "-invite", ledgerId, p, memberId, now, new Date(Date.now() + 86400000).toISOString());
  if (sessionId) ins("INSERT INTO space_unlocks (session_id, ledger_id, unlocked_at) VALUES (?, ?, ?)", sessionId, ledgerId, now);
  ins("INSERT INTO schedule_events (id, ledger_id, title, date, created_at, updated_at) VALUES (?, ?, 'Ev', '2026-01-20', ?, ?)", p + "-ev", ledgerId, now, now);
  ins("INSERT INTO journal_entries (id, ledger_id, title, body, author_member_id, created_at, updated_at) VALUES (?, ?, 'J', 'b', ?, ?, ?)", p + "-j", ledgerId, memberId, now, now);
  ins("INSERT INTO info_items (id, ledger_id, title, owner_member_id, created_at, updated_at) VALUES (?, ?, 'I', ?, ?, ?)", p + "-i", ledgerId, memberId, now, now);
  ins("INSERT INTO simulations (id, ledger_id, title, months, option_a_label, option_b_label, created_at, updated_at) VALUES (?, ?, 'S', 12, 'A', 'B', ?, ?)", p + "-sim", ledgerId, now, now);
  ins("INSERT INTO assets (id, ledger_id, name, purchase_value, purchase_date, created_at, updated_at) VALUES (?, ?, 'Aset', 100000, '2026-01-01', ?, ?)", p + "-asset", ledgerId, now, now);
  ins("INSERT INTO investments (id, ledger_id, type, symbol, name, created_at, updated_at) VALUES (?, ?, 'stock', 'BBCA', 'BBCA', ?, ?)", invId, ledgerId, now, now);
  ins("INSERT INTO investment_trades (id, ledger_id, investment_id, kind, date, created_at, updated_at) VALUES (?, ?, ?, 'buy', '2026-01-10', ?, ?)", p + "-trade", ledgerId, invId, now, now);
  ins("INSERT INTO dca_plans (id, ledger_id, investment_id, name, amount, frequency, created_at, updated_at) VALUES (?, ?, ?, 'DCA', 100000, 'monthly', ?, ?)", p + "-dca", ledgerId, invId, now, now);
  return { txId };
}
function seedUserActivity(userId, sessionId) {
  const now = new Date().toISOString();
  srv.db.prepare("INSERT OR IGNORE INTO activity_days (user_id, date) VALUES (?, '2026-01-01')").run(userId);
  srv.db.prepare("INSERT OR REPLACE INTO badges (user_id, badge_key, earned_at) VALUES (?, 'seed_badge', ?)").run(userId, now);
  if (sessionId) srv.db.prepare("INSERT OR REPLACE INTO space_unlocks (session_id, ledger_id, unlocked_at) VALUES (?, (SELECT id FROM ledgers LIMIT 1), ?)").run(sessionId, now);
}
function assertUserGone(userId, label) {
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(userId).n, 0, label + ": users row remains");
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId).n, 0, label + ": sessions remain");
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM activity_days WHERE user_id = ?").get(userId).n, 0, label + ": activity_days remain");
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM badges WHERE user_id = ?").get(userId).n, 0, label + ": badges remain");
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM members WHERE user_id = ?").get(userId).n, 0, label + ": members still reference user");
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
  assert.equal(meA.status, 200, JSON.stringify(meA.body));
  assert.equal(meB.status, 200, JSON.stringify(meB.body));
  return { id, ownerMember: meA.body.member, joinerMember: meB.body.member };
}

function runCli(args, env) {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, ...args], {
    cwd: REPO_ROOT, env: { ...process.env, ...env }, encoding: "utf8", timeout: 20000,
  });
}

// ---------- tests ----------

test("GET /api/me exposes is_instance_admin for the first registered user only", async () => {
  const first = await srv.register("adm", "Admin Pertama");
  const second = await srv.register("adm", "Admin Kedua");
  const me1 = await srv.raw("GET", "/api/me", { cookie: first.cookie });
  const me2 = await srv.raw("GET", "/api/me", { cookie: second.cookie });
  assert.equal(me1.body.is_instance_admin, true);
  assert.equal(me2.body.is_instance_admin, false);
  const backup1 = await srv.raw("GET", "/api/backup.db", { cookie: first.cookie });
  assert.equal(backup1.status, 200);
  assert.equal(backup1.body.subarray(0, 15).toString("utf8"), "SQLite format 3");
  const backup2 = await srv.raw("GET", "/api/backup.db", { cookie: second.cookie });
  assert.equal(backup2.status, 403);
});

test("POST /api/auth/password validates input, updates hash and revokes other sessions", async () => {
  const u = await srv.register("pw", "Ubah Sandi");
  const c2 = await loginCookie(u.email, "password123", "device-two");
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 200);

  // No session cookie.
  const noAuth = await srv.raw("POST", "/api/auth/password", { body: { current_password: "password123", new_password: "longerpass456" } });
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.body.code, "unauthorized");

  // Wrong current password.
  let r = await srv.raw("POST", "/api/auth/password", { cookie: u.cookie, body: { current_password: "wrongpass123", new_password: "longerpass456" } });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "invalid_credentials");

  // Weak new password.
  r = await srv.raw("POST", "/api/auth/password", { cookie: u.cookie, body: { current_password: "password123", new_password: "short" } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "weak_password");

  // New password equals current.
  r = await srv.raw("POST", "/api/auth/password", { cookie: u.cookie, body: { current_password: "password123", new_password: "password123" } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "same_password");

  // Failed attempts keep both sessions and the old password.
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 200);
  assert.equal((await login(u.email, "password123")).status, 200);

  // Success keeps the current session, revokes the others, changes the login password.
  r = await srv.raw("POST", "/api/auth/password", { cookie: u.cookie, body: { current_password: "password123", new_password: "longerpass456" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true });
  assert.equal((await srv.raw("GET", "/api/me", { cookie: u.cookie })).status, 200);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 401);
  assert.equal((await login(u.email, "password123")).status, 401);
  const fresh = await loginCookie(u.email, "longerpass456", "device-three");
  assert.equal((await srv.raw("GET", "/api/me", { cookie: fresh })).status, 200);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 401);
  const list = await srv.raw("GET", "/api/auth/sessions", { cookie: u.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.body.count, 2);
  assert.equal(list.body.items.filter((s) => s.current).length, 1);
});

test("session list, single revoke and revoke-others are scoped to the current user", async () => {
  const u = await srv.register("ses", "Kelola Sesi");
  const other = await srv.register("ses-other", "Orang Lain");
  const c1 = await loginCookie(u.email, "password123", "UA-one");
  const c2 = await loginCookie(u.email, "password123", "UA-two");
  const c3 = await loginCookie(u.email, "password123", "UA-three");
  // 4 sessions: register cookie + 3 logins.
  const list = await srv.raw("GET", "/api/auth/sessions", { cookie: c1 });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.count, 4);
  assert.equal(list.body.items.length, 4);
  assert.equal(list.body.items.filter((s) => s.current).length, 1);
  const ids = new Map();
  for (const item of list.body.items) {
    assert.deepEqual(Object.keys(item).sort(), ["created_at", "current", "expires_at", "id", "last_used_at", "user_agent"].sort());
    assert.equal("token_hash" in item, false);
    assert.equal("token" in item, false);
    if (item.user_agent) ids.set(item.user_agent, item.id);
  }
  assert.ok(ids.get("UA-one") && ids.get("UA-two") && ids.get("UA-three"));
  const currentId = list.body.items.find((s) => s.current).id;
  assert.equal(currentId, ids.get("UA-one"));

  // The other user only sees their own session.
  const otherList = await srv.raw("GET", "/api/auth/sessions", { cookie: other.cookie });
  assert.equal(otherList.body.count, 1);
  assert.notEqual(otherList.body.items[0].id, currentId);
  assert.ok(!list.body.items.some((s) => s.id === otherList.body.items[0].id));

  // Another user cannot revoke one of u's sessions.
  let r = await srv.raw("DELETE", "/api/auth/sessions/" + ids.get("UA-two"), { cookie: other.cookie });
  assert.equal(r.status, 404);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 200);

  // Revoke one own non-current session.
  r = await srv.raw("DELETE", "/api/auth/sessions/" + ids.get("UA-two"), { cookie: c1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true });
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 401);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c1 })).status, 200);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c3 })).status, 200);
  r = await srv.raw("DELETE", "/api/auth/sessions/" + ids.get("UA-two"), { cookie: c1 });
  assert.equal(r.status, 404);
  r = await srv.raw("DELETE", "/api/auth/sessions/does-not-exist", { cookie: c1 });
  assert.equal(r.status, 404);

  // Revoke all other sessions, keeping the current one.
  r = await srv.raw("DELETE", "/api/auth/sessions", { cookie: c1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true, revoked: 2 });
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c3 })).status, 401);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: u.cookie })).status, 401);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c1 })).status, 200);
  const after = await srv.raw("GET", "/api/auth/sessions", { cookie: c1 });
  assert.equal(after.body.count, 1);
  assert.equal(after.body.items[0].current, true);
  assert.equal(after.body.items[0].id, ids.get("UA-one"));

  // Revoking the current session clears the cookie.
  r = await srv.raw("DELETE", "/api/auth/sessions/" + ids.get("UA-one"), { cookie: c1 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.match(setCookies(r), /bd_session=;/);
  assert.match(setCookies(r), /Max-Age=0/);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c1 })).status, 401);

  // Unauthenticated access is rejected.
  assert.equal((await srv.raw("GET", "/api/auth/sessions")).status, 401);
  assert.equal((await srv.raw("DELETE", "/api/auth/sessions")).status, 401);
});

test("DELETE /api/auth/account validates password + confirm and cascades personal data", async () => {
  const victim = await srv.register("del", "Hapus Akun");
  const control = await srv.register("del-ctrl", "Kontrol");
  const c2 = await loginCookie(victim.email, "password123", "device-two");
  const personalMember = memberIdOf(victim.personal, victim.userId);
  const sessionId = sessionIdOf(victim.userId);
  const controlMember = memberIdOf(control.personal, control.userId);
  const controlSeed = seedLedgerData(control.personal, controlMember);
  seedLedgerData(victim.personal, personalMember, { sessionId });
  seedUserActivity(victim.userId, sessionId);
  const receiptDir = path.join(srv.cfg.receiptsDir, victim.personal);
  fs.mkdirSync(receiptDir, { recursive: true });
  fs.writeFileSync(path.join(receiptDir, "r1.jpg"), Buffer.from([1, 2, 3]));

  // Wrong password.
  let r = await srv.raw("DELETE", "/api/auth/account", { cookie: victim.cookie, body: { password: "wrong-password", confirm: "DELETE" } });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, "invalid_credentials");
  // Wrong/incomplete confirm string.
  for (const confirm of ["delete", "DELET", "", undefined]) {
    r = await srv.raw("DELETE", "/api/auth/account", { cookie: victim.cookie, body: { password: "password123", confirm } });
    assert.equal(r.status, 400, "confirm=" + confirm + " -> " + r.status);
  }
  assert.equal((await srv.raw("GET", "/api/me", { cookie: victim.cookie })).status, 200);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 200);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(victim.personal).n > 0, true);

  // Successful deletion.
  r = await srv.raw("DELETE", "/api/auth/account", { cookie: victim.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { ok: true });
  assert.match(setCookies(r), /bd_session=;/);
  assert.match(setCookies(r), /Max-Age=0/);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: victim.cookie })).status, 401);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: c2 })).status, 401);
  assert.equal((await login(victim.email, "password123")).status, 401);
  assert.equal((await login(victim.email, "password123", "after-delete")).body.code, "invalid_credentials");

  // User-scoped rows and every row of the personal ledger are gone; receipt files removed.
  assertUserGone(victim.userId, "victim");
  assertLedgerGone(victim.personal, "victim personal");
  assert.equal(fs.existsSync(receiptDir), false);

  // Control user data is untouched.
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE id = ?").get(controlSeed.txId).n, 1);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: control.cookie })).status, 200);
});

test("deleting a shared-space owner transfers ownership to the earliest remaining member", async () => {
  const a = await srv.register("own-a", "Pemilik A");
  const b = await srv.register("own-b", "Anggota B");
  const couple = await makeCouple(a, b, "Rumah Tangga A");
  const shared = seedLedgerData(couple.id, couple.ownerMember.id);
  const aPersonalMember = memberIdOf(a.personal, a.userId);
  const aSession = sessionIdOf(a.userId);
  seedLedgerData(a.personal, aPersonalMember, { sessionId: aSession });
  seedUserActivity(a.userId, aSession);
  const bPersonalMember = memberIdOf(b.personal, b.userId);
  const bSeed = seedLedgerData(b.personal, bPersonalMember);

  const del = await srv.raw("DELETE", "/api/auth/account", { cookie: a.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assertUserGone(a.userId, "owner A");
  assertLedgerGone(a.personal, "owner A personal");
  assert.equal((await login(a.email, "password123")).status, 401);

  // Shared space survives with B as owner.
  const led = srv.db.prepare("SELECT * FROM ledgers WHERE id = ?").get(couple.id);
  assert.ok(led, "couple ledger should remain");
  assert.equal(led.owner_user_id, b.userId);
  assert.equal(led.deleted_at, null);
  const meB = await srv.raw("GET", "/api/me", { cookie: b.cookie, ledger: couple.id });
  assert.equal(meB.status, 200, JSON.stringify(meB.body));
  assert.equal(meB.body.member.role, "owner");
  assert.equal(meB.body.member.public_role, "owner");
  assert.equal(meB.body.ledger.owner_user_id, b.userId);
  assert.equal(meB.body.spaces.find((s) => s.id === couple.id).is_owner, true);
  const members = await srv.raw("GET", "/api/spaces/" + couple.id + "/members", { cookie: b.cookie });
  assert.equal(members.status, 200);
  assert.equal(members.body.members.length, 1);
  assert.equal(members.body.members[0].id, couple.joinerMember.id);
  assert.equal(members.body.members[0].role, "owner");

  // A's member row is detached (user_id NULL, soft-deleted) and keeps its display name.
  const aMember = srv.db.prepare("SELECT * FROM members WHERE id = ?").get(couple.ownerMember.id);
  assert.equal(aMember.user_id, null);
  assert.ok(aMember.deleted_at);
  assert.equal(aMember.display_name, "Pemilik A");
  const heirLog = srv.db.prepare("SELECT COUNT(*) AS n FROM change_log WHERE ledger_id = ? AND entity = 'members' AND row_id = ? AND op = 'upsert'").get(couple.id, couple.joinerMember.id).n;
  assert.ok(heirLog >= 1, "promotion should be logged for sync");
  // Shared history survived and still resolves A's display name.
  const hist = srv.db.prepare("SELECT t.id, m.display_name AS member_name FROM transactions t LEFT JOIN members m ON m.id = t.member_id AND m.ledger_id = t.ledger_id WHERE t.id = ?").get(shared.txId);
  assert.ok(hist, "shared transaction should remain");
  assert.equal(hist.member_name, "Pemilik A");
  const coupleCount = srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(couple.id).n;
  assert.ok(coupleCount >= 1, "couple ledger data should remain");
  // B's own data is untouched.
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE id = ?").get(bSeed.txId).n, 1);
});

test("deleting an owned shared space with no other member purges all its data", async () => {
  const a = await srv.register("solo", "Sendiri");
  const created = await srv.raw("POST", "/api/spaces", { cookie: a.cookie, body: { mode: "couple", name: "Solo Couple" } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const solo = created.body.space.id;
  const meSolo = await srv.raw("GET", "/api/me", { cookie: a.cookie, ledger: solo });
  assert.equal(meSolo.status, 200);
  const soloSession = sessionIdOf(a.userId);
  seedLedgerData(solo, meSolo.body.member.id, { sessionId: soloSession });
  seedLedgerData(a.personal, memberIdOf(a.personal, a.userId), { sessionId: soloSession });
  seedUserActivity(a.userId, soloSession);
  fs.mkdirSync(path.join(srv.cfg.receiptsDir, solo), { recursive: true });
  fs.writeFileSync(path.join(srv.cfg.receiptsDir, solo, "x.jpg"), Buffer.from([1, 2, 3]));

  const del = await srv.raw("DELETE", "/api/auth/account", { cookie: a.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assertUserGone(a.userId, "solo owner");
  assertLedgerGone(solo, "solo shared space");
  assertLedgerGone(a.personal, "solo personal space");
  assert.equal(fs.existsSync(path.join(srv.cfg.receiptsDir, solo)), false);
});

test("deleting a non-owner shared-space member detaches the membership and keeps the space", async () => {
  const a = await srv.register("mem-a", "Pemilik");
  const b = await srv.register("mem-b", "Anggota");
  const couple = await makeCouple(a, b, "Ruang Pasangan");
  const shared = seedLedgerData(couple.id, couple.joinerMember.id);
  seedLedgerData(b.personal, memberIdOf(b.personal, b.userId), { sessionId: sessionIdOf(b.userId) });
  seedUserActivity(b.userId, sessionIdOf(b.userId));

  const del = await srv.raw("DELETE", "/api/auth/account", { cookie: b.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  assertUserGone(b.userId, "member B");
  assertLedgerGone(b.personal, "member B personal");
  assert.equal((await login(b.email, "password123")).status, 401);

  // Space and owner remain untouched.
  const led = srv.db.prepare("SELECT * FROM ledgers WHERE id = ?").get(couple.id);
  assert.ok(led, "shared space should remain");
  assert.equal(led.owner_user_id, a.userId);
  const meA = await srv.raw("GET", "/api/me", { cookie: a.cookie, ledger: couple.id });
  assert.equal(meA.status, 200);
  assert.equal(meA.body.member.role, "owner");
  assert.equal(meA.body.ledger.owner_user_id, a.userId);
  const members = await srv.raw("GET", "/api/spaces/" + couple.id + "/members", { cookie: a.cookie });
  assert.equal(members.status, 200);
  assert.equal(members.body.members.length, 1);
  assert.equal(members.body.members[0].id, couple.ownerMember.id);
  // B's member row keeps the display name for history; no active user reference remains.
  const bMember = srv.db.prepare("SELECT * FROM members WHERE id = ?").get(couple.joinerMember.id);
  assert.equal(bMember.user_id, null);
  assert.ok(bMember.deleted_at);
  assert.equal(bMember.display_name, "Anggota");
  const hist = srv.db.prepare("SELECT t.id, m.display_name AS member_name FROM transactions t LEFT JOIN members m ON m.id = t.member_id AND m.ledger_id = t.ledger_id WHERE t.id = ?").get(shared.txId);
  assert.ok(hist);
  assert.equal(hist.member_name, "Anggota");
  assert.equal((await srv.raw("GET", "/api/me", { cookie: a.cookie })).status, 200);
});

test("business owner deletion promotes the earliest remaining member (sort order)", async () => {
  const owner = await srv.register("biz-owner", "Owner Bisnis");
  const mgr = await srv.register("biz-mgr", "Manajer");
  const adm = await srv.register("biz-adm", "Admin");
  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "business", name: "Usaha Uji" } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const biz = created.body.space.id;
  const inv1 = await srv.raw("POST", "/api/spaces/" + biz + "/invites", { cookie: owner.cookie, body: { role: "manager" } });
  assert.equal(inv1.status, 201, JSON.stringify(inv1.body));
  assert.equal((await srv.raw("POST", "/api/spaces/join", { cookie: mgr.cookie, body: { code: inv1.body.code } })).status, 200);
  const inv2 = await srv.raw("POST", "/api/spaces/" + biz + "/invites", { cookie: owner.cookie, body: { role: "admin" } });
  assert.equal(inv2.status, 201, JSON.stringify(inv2.body));
  assert.equal((await srv.raw("POST", "/api/spaces/join", { cookie: adm.cookie, body: { code: inv2.body.code } })).status, 200);
  const mgrJoin = srv.db.prepare("SELECT m.id, m.sort FROM members m WHERE m.ledger_id = ? AND m.user_id = ?").get(biz, mgr.userId);
  const admJoin = srv.db.prepare("SELECT m.id, m.sort FROM members m WHERE m.ledger_id = ? AND m.user_id = ?").get(biz, adm.userId);
  assert.ok(mgrJoin.sort < admJoin.sort);
  // The business ledger's Prive wallet points into the owner's personal space; deletion must clear it.
  const priveAccount = srv.db.prepare("SELECT id FROM accounts WHERE ledger_id = ? AND kind = 'cash' AND deleted_at IS NULL LIMIT 1").get(owner.personal);
  const prive = await srv.raw("PUT", "/api/spaces/" + biz + "/prive", { cookie: owner.cookie, body: { account_id: priveAccount.id } });
  assert.equal(prive.status, 200, JSON.stringify(prive.body));

  const del = await srv.raw("DELETE", "/api/auth/account", { cookie: owner.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));
  const led = srv.db.prepare("SELECT * FROM ledgers WHERE id = ?").get(biz);
  assert.ok(led);
  assert.equal(led.owner_user_id, mgr.userId);
  assert.equal(led.prive_account_id, null);
  const meMgr = await srv.raw("GET", "/api/me", { cookie: mgr.cookie, ledger: biz });
  assert.equal(meMgr.status, 200, JSON.stringify(meMgr.body));
  assert.equal(meMgr.body.member.public_role, "owner");
  assert.equal(meMgr.body.ledger.owner_user_id, mgr.userId);
  const meAdm = await srv.raw("GET", "/api/me", { cookie: adm.cookie, ledger: biz });
  assert.equal(meAdm.status, 200);
  assert.equal(meAdm.body.member.public_role, "admin");
  assert.notEqual(meAdm.body.ledger.owner_user_id, adm.userId);
  assert.equal(srv.db.prepare("SELECT role FROM members WHERE id = ?").get(admJoin.id).role, "member");
});

test("CLI reset-password and sessions revoke work against the configured database", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-cli-"));
  try {
    const dbPath = path.join(dir, "bendahara.db");
    const env = { DATA_DIR: dir, DB_PATH: dbPath, BACKUP_DIR: path.join(dir, "backups"), LOG_LEVEL: "info", RATES_ENABLED: "0" };
    const db = openDb(dbPath);
    const now = new Date().toISOString();
    const userId = "cli-user-1";
    db.prepare("INSERT INTO users (id, username, display_name, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(userId, "cli@example.com", "CLI User", "cli@example.com", hashSecret("password123"), now, now);
    createSession(db, userId, "cli-test-1");
    createSession(db, userId, "cli-test-2");
    db.close();

    let r = runCli(["reset-password", "missing@example.com", "newpassword456"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /user not found/);

    r = runCli(["reset-password", "cli@example.com", "short"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /8-200/);

    r = runCli(["reset-password", "CLI@example.com", "newpassword456"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /"msg":"password_reset"/);
    assert.match(r.stdout, /"sessions_revoked":2/);
    assert.equal((r.stdout + r.stderr).includes("newpassword456"), false, "new password must not be echoed");

    let db2 = openDb(dbPath);
    const u = db2.prepare("SELECT * FROM users WHERE id = ?").get(userId);
    assert.equal(verifySecret("password123", u.password_hash), false);
    assert.equal(verifySecret("newpassword456", u.password_hash), true);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId).n, 0);
    createSession(db2, userId, "cli-after-1");
    createSession(db2, userId, "cli-after-2");
    db2.close();

    r = runCli(["sessions", "revoke", "cli@example.com"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /"msg":"sessions_revoked"/);
    assert.match(r.stdout, /"revoked":2/);
    db2 = openDb(dbPath);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId).n, 0);
    db2.close();

    r = runCli(["sessions", "revoke", "nobody@example.com"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /user not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
