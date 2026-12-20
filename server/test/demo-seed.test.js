// Self-contained integration tests for the demo seeder and the seed-demo CLI.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { openDb } from "../src/db/db.js";
import { hashSecret, findUserByIdentifier } from "../src/v3/auth.js";
import { seedDemo, DEMO_SPACE_NAMES, DEMO_MARKER_KEY, DEMO_IDS_KEY } from "../src/demo/seed.js";
import { loadLedger } from "../src/api/data.js";
import { budgetMonthCycle } from "../src/domain/v3-finance.js";
import { addMonths, todayIn } from "../src/domain/date.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const CLI = path.join(REPO_ROOT, "server", "src", "cli.js");

let srv;

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-demo-"));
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
    const email = prefix + "-" + seq + "-" + Math.random().toString(16).slice(2, 8) + "@example.test";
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

function userRow(email) {
  return findUserByIdentifier(srv.db, email);
}

function dbCount(sql, ...args) {
  return Number(srv.db.prepare(sql).get(...args).n || 0);
}

function changeSeq() {
  return Number(srv.db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM change_log").get().n || 0);
}

function runCli(args, env) {
  return spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, ...args], {
    cwd: REPO_ROOT, env: { ...process.env, ...env }, encoding: "utf8", timeout: 30000,
  });
}

// Shared state across ordered tests.
const state = {};

// ---------- tests ----------

test("seedDemo seeds personal, couple and business demo spaces for an existing user", async () => {
  const demo = await srv.register("demo", "Demo User");
  const other = await srv.register("other", "Other User");
  state.demo = demo;
  state.other = other;

  // An unrelated space owned by the demo user (same mode as the business demo, different name).
  const unrel = await srv.raw("POST", "/api/spaces", { cookie: demo.cookie, body: { mode: "business", name: "Usaha Nyata" } });
  assert.equal(unrel.status, 201, JSON.stringify(unrel.body));
  const unrelId = unrel.body.space.id;
  state.unrelated = { id: unrelId };
  const unrelRefs = await refs(demo, unrelId);
  const unrelAcct = unrelRefs.accounts[0];
  const unrelCat = unrelRefs.categories.find((c) => c.kind === "expense");
  const unrelTx = await pushOp(demo, unrelId, "transactions", randomUUID(), {
    kind: "expense", date: demo.today, account_id: unrelAcct.id, category_id: unrelCat.id,
    amount: 12_345, currency: "IDR", rate_to_base: 1, base_amount: 12_345, member_id: null,
    note: "Real data that must stay untouched", tag_ids: [],
  });
  state.unrelated.txId = unrelTx.id;
  state.unrelated.ledgerVersion = Number(srv.db.prepare("SELECT version FROM ledgers WHERE id = ?").get(unrelId).version);

  // Another user's own couple space with a transaction.
  const otherSpace = await srv.raw("POST", "/api/spaces", { cookie: other.cookie, body: { mode: "couple", name: "Rumah Nyata" } });
  assert.equal(otherSpace.status, 201, JSON.stringify(otherSpace.body));
  const otherId = otherSpace.body.space.id;
  state.otherSpace = { id: otherId };
  const otherRefs = await refs(other, otherId);
  const otherTx = await pushOp(other, otherId, "transactions", randomUUID(), {
    kind: "expense", date: other.today, account_id: otherRefs.accounts[0].id,
    category_id: otherRefs.categories.find((c) => c.kind === "expense").id,
    amount: 55_000, currency: "IDR", rate_to_base: 1, base_amount: 55_000, member_id: null,
    note: "Other user data", tag_ids: [],
  });
  state.otherSpace.txId = otherTx.id;

  const user = userRow(demo.email);
  assert.ok(user, "demo user row exists");
  const summary = seedDemo(srv.db, { user, mode: "all", reset: false, tz: "Asia/Makassar" });
  state.summary = summary;
  state.seedCounts = {};
  assert.equal(summary.ok, true);
  assert.equal(summary.spaces.length, 3);
  const byKey = Object.fromEntries(summary.spaces.map((s) => [s.key, s]));
  for (const s of summary.spaces) assert.equal(s.action, "seeded", JSON.stringify(s));
  state.spaces = {
    personal: byKey.personal.id,
    couple: byKey.couple.id,
    business: byKey.business.id,
  };
  state.seedCounts = { personal: byKey.personal.counts, couple: byKey.couple.counts, business: byKey.business.counts };
  for (const s of summary.spaces) {
    const row = srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ? AND deleted_at IS NULL").get(s.id, "L:" + DEMO_MARKER_KEY);
    assert.equal(JSON.parse(row.value), "1", s.key + " marker");
    const idsRow = srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ? AND deleted_at IS NULL").get(s.id, "L:" + DEMO_IDS_KEY);
    assert.ok(JSON.parse(idsRow.value).transactions.length > 0, s.key + " demo ids");
  }

  // Counts: personal
  const p = byKey.personal.counts;
  assert.equal(p.members, 1);
  assert.equal(p.accounts, 6);
  assert.equal(p.categories, 47);
  assert.equal(p.tags, 4);
  assert.ok(p.transactions >= 75 && p.transactions <= 90, "personal tx count " + p.transactions);
  assert.equal(p.pending_transactions, 0);
  assert.equal(p.budgets, 12);
  assert.equal(p.goals, 3);
  assert.equal(p.recurring, 6);
  assert.equal(p.loans, 1);
  assert.equal(p.card_statements, 1);
  assert.equal(p.assets, 3);
  assert.equal(p.investments, 4);
  assert.equal(p.investment_trades, 8);
  assert.equal(p.dca_plans, 2);
  assert.equal(p.schedule_events, 0);
  assert.equal(p.journal_entries, 0);
  assert.equal(p.info_items, 0);
  assert.equal(p.simulations, 0);

  // Counts: couple
  const c = byKey.couple.counts;
  assert.equal(c.members, 2);
  assert.equal(c.accounts, 6);
  assert.equal(c.categories, 47);
  assert.equal(c.tags, 3);
  assert.equal(c.transactions, 82);
  assert.equal(c.pending_transactions, 0);
  assert.equal(c.budgets, 12);
  assert.equal(c.goals, 2);
  assert.equal(c.recurring, 5);
  assert.equal(c.loans, 0);
  assert.equal(c.card_statements, 1);
  assert.equal(c.schedule_events, 4);
  assert.equal(c.journal_entries, 3);
  assert.equal(c.info_items, 3);
  assert.equal(c.simulations, 2);

  // Counts: business
  const b = byKey.business.counts;
  assert.equal(b.members, 2);
  assert.equal(b.accounts, 3);
  assert.equal(b.categories, 56);
  assert.equal(b.tags, 3);
  assert.equal(b.transactions, 43);
  assert.equal(b.pending_transactions, 2);
  assert.equal(b.rejected_transactions, 1);
  assert.equal(b.budgets, 10);
  assert.equal(b.goals, 2);
  assert.equal(b.recurring, 4);
  assert.equal(b.assets, 2);
  assert.equal(b.schedule_events, 3);
  assert.equal(b.journal_entries, 3);
  assert.equal(b.info_items, 2);
  assert.equal(b.simulations, 2);
  assert.equal(b.investments, 0);

  // Gamification summary
  assert.equal(summary.gamification.activity_days, 32);
  assert.ok(summary.gamification.badges.includes("first_tx"));
  assert.ok(summary.gamification.badges.includes("streak_30"));
  assert.ok(summary.gamification.badges.includes("couple_space"));
  assert.ok(summary.gamification.badges.includes("business_space"));
  assert.ok(!summary.gamification.badges.includes("pin_set"));
});

test("seeded data is readable through the API and sync pull", async () => {
  const demo = state.demo;
  const me = await srv.raw("GET", "/api/me", { cookie: demo.cookie });
  assert.equal(me.status, 200);
  const spaceNames = me.body.spaces.map((s) => s.name).sort();
  assert.deepEqual(spaceNames, ["Demo Bisnis", "Demo Rumah Tangga", "Pribadi", "Usaha Nyata"].sort());
  const personalSpace = me.body.spaces.find((s) => s.id === state.spaces.personal);
  const coupleSpace = me.body.spaces.find((s) => s.id === state.spaces.couple);
  const bizSpace = me.body.spaces.find((s) => s.id === state.spaces.business);
  assert.equal(personalSpace.mode, "personal");
  assert.equal(coupleSpace.mode, "couple");
  assert.equal(bizSpace.mode, "business");
  assert.equal(coupleSpace.member_count, 2);
  assert.equal(coupleSpace.review_threshold, 500_000);
  assert.equal(bizSpace.approval_required, true);
  assert.equal(bizSpace.approval_threshold, 1_000_000);
  assert.equal(bizSpace.org_pin_enabled, false);
  assert.equal(bizSpace.profile.business_type, "Perdagangan");
  assert.ok(bizSpace.owner_user_id === demo.userId);

  // ---- Personal: generic entities ----
  const p = state.spaces.personal;
  const get = (p2, ledger) => srv.raw("GET", p2, { cookie: demo.cookie, ledger });
  const pTx = await get("/api/transactions?limit=500", p);
  assert.equal(pTx.status, 200);
  // 81 personal demo transactions + 3 Prive mirror transactions written by the business seed.
  assert.equal(pTx.body.items.length, state.seedCounts.personal.transactions + 3);
  const today = demo.today;
  const oldestAllowed = addMonths(today, -3).slice(0, 7) + "-01";
  for (const t of pTx.body.items) {
    assert.ok(t.date >= oldestAllowed, "tx date " + t.date + " too old");
    assert.ok(t.date <= today, "tx date " + t.date + " in future");
    assert.equal(t.approval_status, "approved");
  }
  assert.ok(pTx.body.items.some((t) => t.kind === "income"));
  assert.ok(pTx.body.items.some((t) => t.kind === "expense"));
  assert.ok(pTx.body.items.some((t) => t.kind === "transfer"));
  assert.ok(pTx.body.items.some((t) => t.date.slice(0, 7) === today.slice(0, 7) && t.kind === "income"), "current-month income exists");

  const pAccounts = (await get("/api/accounts?limit=500", p)).body.items;
  assert.deepEqual(pAccounts.map((a) => a.name).sort(), ["Bank", "Dompet Digital", "Kartu Kredit", "Pinjaman Bank", "Tabungan", "Tunai"].sort());
  assert.equal(pAccounts.find((a) => a.name === "Kartu Kredit").credit_limit, 15_000_000);
  assert.equal(pAccounts.find((a) => a.name === "Pinjaman Bank").kind, "loan_payable");
  state.personalTunaiId = pAccounts.find((a) => a.name === "Tunai").id;

  const pBudgets = (await get("/api/budgets?limit=500", p)).body.items;
  assert.equal(pBudgets.length, 12);
  const pGoals = (await get("/api/goals?limit=500", p)).body.items;
  assert.equal(pGoals.length, 3);
  assert.ok(pGoals.some((g) => g.achieved_at), "one achieved goal for the badge");
  assert.equal((await get("/api/recurring?limit=500", p)).body.items.length, 6);
  assert.equal((await get("/api/loans?limit=500", p)).body.items.length, 1);
  assert.equal((await get("/api/card_statements?limit=500", p)).body.items.length, 1);
  assert.equal((await get("/api/tags?limit=500", p)).body.items.length, 4);
  const pSettings = (await get("/api/settings?limit=500", p)).body.items;
  const setting = (items, key) => items.find((s) => s.id === "L:" + key);
  assert.equal(setting(pSettings, DEMO_MARKER_KEY).value, "1");
  assert.equal(setting(pSettings, "emergency_months").value, 6);
  assert.deepEqual(setting(pSettings, "investment_targets").value, { stock: 40, mutual_fund: 25, gold: 20, crypto: 15 });

  // Budget warnings: at least one "warn" and one "over" in the current cycle.
  const ledgerData = loadLedger(srv.db, p);
  const summaryNow = budgetMonthCycle(ledgerData, today.slice(0, 7), 1, 80);
  const statuses = summaryNow.items.map((i) => i.status);
  assert.ok(statuses.includes("warn"), "has near-limit budget: " + JSON.stringify(statuses));
  assert.ok(statuses.includes("over"), "has over-budget category: " + JSON.stringify(statuses));
  assert.ok(statuses.includes("ok"), "has healthy budget: " + JSON.stringify(statuses));

  // ---- Personal: v3 wealth features ----
  const assets = await get("/api/assets", p);
  assert.equal(assets.status, 200);
  assert.equal(assets.body.items.length, 3);
  assert.ok(assets.body.summary.current_total > 0);
  const inv = await get("/api/investments", p);
  assert.equal(inv.status, 200);
  assert.equal(inv.body.items.length, 4);
  assert.ok(inv.body.summary.market_value > 0);
  assert.equal(Object.values(inv.body.targets).reduce((s, n) => s + n, 0), 100);
  const stock = inv.body.items.find((i) => i.symbol === "DEMO" && i.type === "stock");
  const trades = await get("/api/investments/" + stock.id + "/trades", p);
  assert.equal(trades.status, 200);
  assert.equal(trades.body.items.length, 4);
  assert.ok(trades.body.items.some((t) => t.kind === "sell"));
  assert.ok(trades.body.items.some((t) => t.kind === "dividend"));
  const dca = await get("/api/dca", p);
  assert.equal(dca.status, 200);
  assert.equal(dca.body.items.length, 2);

  // ---- Couple: members, review, schedule, journal, info, simulations ----
  const c = state.spaces.couple;
  const members = await get("/api/spaces/" + c + "/members", c);
  assert.equal(members.status, 200);
  assert.equal(members.body.members.length, 2);
  const dewi = members.body.members.find((m) => m.display_name === "Dewi (Demo)");
  assert.ok(dewi, "second synthetic member exists");
  assert.equal(dewi.role, "member");
  assert.equal(dewi.is_self, false);
  assert.equal(dewi.is_owner, false);
  state.dewiMemberId = dewi.id;
  const coupleSelfId = members.body.members.find((m) => m.is_self).id;

  const coupleAccounts = (await get("/api/accounts?limit=500", c)).body.items;
  assert.equal(coupleAccounts.length, 6);
  const acctByName = Object.fromEntries(coupleAccounts.map((a) => [a.name, a]));
  assert.equal(acctByName["Rekening Bersama"].owner_member_id, null);
  assert.equal(acctByName["Dompet Pribadi"].owner_member_id, coupleSelfId);
  assert.equal(acctByName["Dompet Dewi"].owner_member_id, dewi.id);

  const review = await get("/api/review", c);
  assert.equal(review.status, 200);
  assert.equal(review.body.threshold, 500_000);
  assert.equal(review.body.items.length, 1);
  assert.equal(review.body.items[0].note, "Biaya sekolah semester");
  assert.equal(review.body.items[0].amount, 3_250_000);
  assert.equal(review.body.items[0].member_name, "Dewi (Demo)");
  state.reviewTxId = review.body.items[0].id;

  const sched = await get("/api/schedule", c);
  assert.equal(sched.status, 200);
  assert.equal(sched.body.items.length, 4);
  const soon = sched.body.items.filter((e) => e.date > today && e.date <= today.slice(0, 8) + "99");
  assert.ok(soon.length >= 1);
  const upcoming = sched.body.items.filter((e) => e.date >= today);
  assert.ok(upcoming.length >= 3, "some schedule events are upcoming");

  const journal = await get("/api/journal", c);
  assert.equal(journal.status, 200);
  assert.equal(journal.body.items.length, 3);
  assert.ok(journal.body.items.some((j) => j.visibility === "private" && j.author_member_id === coupleSelfId));
  assert.ok(journal.body.items.some((j) => j.visibility === "shared" && j.author_member_id === dewi.id));

  const info = await get("/api/info", c);
  assert.equal(info.status, 200);
  assert.equal(info.body.items.length, 3);
  assert.ok(info.body.items.some((i) => i.visibility === "private" && i.owner_member_id === coupleSelfId));
  assert.ok(info.body.items.some((i) => i.visibility === "shared"));

  const sims = await get("/api/simulations", c);
  assert.equal(sims.status, 200);
  assert.equal(sims.body.items.length, 2);
  assert.ok(["a", "b", "tie"].includes(sims.body.items[0].cheaper));

  // ---- Business: approvals, P&L, Prive, journal/info/simulations/schedule ----
  const b = state.spaces.business;
  const approvals = await get("/api/approvals", b);
  assert.equal(approvals.status, 200);
  assert.equal(approvals.body.items.length, 3);
  const pending = approvals.body.items.filter((t) => t.approval_status === "pending");
  const rejected = approvals.body.items.filter((t) => t.approval_status === "rejected");
  assert.equal(pending.length, 2);
  assert.equal(rejected.length, 1);
  for (const t of pending) {
    assert.ok(t.amount > 1_000_000, "pending amount above approval threshold");
    assert.equal(t.member_name, "Bima (Demo)");
  }
  assert.equal(rejected[0].rejection_reason, "Belum sesuai anggaran bulan ini");
  state.pendingIds = pending.map((t) => t.id);

  const pnl = await get("/api/business/pnl", b);
  assert.equal(pnl.status, 200);
  assert.ok(pnl.body.income > 0);
  assert.ok(pnl.body.expense > 0);
  assert.equal(pnl.body.net, pnl.body.income - pnl.body.expense);
  assert.ok(pnl.body.tx_count > 0);
  // Pending/rejected rows must not be counted in P&L.
  assert.equal(pnl.body.tx_count, srv.db.prepare(
    "SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND approval_status = 'approved' AND kind IN ('income','expense') AND date >= ? AND date <= ?"
  ).get(b, pnl.body.from, pnl.body.to).n);

  const prive = await get("/api/spaces/" + b + "/prive", b);
  assert.equal(prive.status, 200);
  assert.equal(prive.body.enabled, true);
  assert.equal(prive.body.account_id, state.personalTunaiId);
  assert.equal(prive.body.history.length, 3);
  assert.ok(prive.body.history.some((h) => h.kind === "income" && h.category_name === "Modal Owner"));
  assert.ok(prive.body.history.some((h) => h.kind === "expense" && h.category_name === "Prive Owner"));

  assert.equal((await get("/api/schedule", b)).body.items.length, 3);
  assert.equal((await get("/api/journal", b)).body.items.length, 3);
  assert.equal((await get("/api/info", b)).body.items.length, 2);
  assert.equal((await get("/api/simulations", b)).body.items.length, 2);
  const bizMembers = await get("/api/spaces/" + b + "/members", b);
  const bima = bizMembers.body.members.find((m) => m.display_name === "Bima (Demo)");
  assert.ok(bima, "manager member exists");
  assert.equal(bima.role, "manager");
  assert.equal(bima.internal_role, "admin");
  state.bimaMemberId = bima.id;

  // ---- Gamification endpoint ----
  const gam = await get("/api/gamification", state.spaces.personal);
  assert.equal(gam.status, 200);
  assert.ok(gam.body.streak >= 30, "streak " + gam.body.streak);
  assert.equal(gam.body.level.name, "Ranting");
  const earned = gam.body.badges.filter((x) => x.earned).map((x) => x.key);
  for (const key of ["first_tx", "first_budget", "goal_reached", "first_investment", "streak_7", "streak_30", "couple_space", "business_space"]) {
    assert.ok(earned.includes(key), "badge " + key + " earned");
  }
  assert.ok(!earned.includes("pin_set"), "PIN badge not earned (no PIN set)");

  // ---- Sync pull: seeded rows are visible and pullable ----
  const pull = await get("/api/sync/pull?since=0&limit=5000", p);
  assert.equal(pull.status, 200);
  assert.ok(pull.body.cursor > 0);
  for (const entity of ["accounts", "categories", "transactions", "budgets", "goals", "loans", "recurring", "tags", "settings", "members"]) {
    assert.ok(Array.isArray(pull.body.changes[entity]) && pull.body.changes[entity].length > 0, "pull has " + entity);
  }
  assert.equal(pull.body.changes.transactions.length, state.seedCounts.personal.transactions + 3);
  for (const t of pull.body.changes.transactions) assert.ok(t.version > 0);
  const pulledSetting = pull.body.changes.settings.find((s) => s.id === "L:" + DEMO_MARKER_KEY);
  assert.equal(pulledSetting.value, "1");
  const pull2 = await get("/api/sync/pull?since=" + pull.body.cursor, p);
  assert.equal(pull2.status, 200);
  assert.deepEqual(pull2.body.changes, {});
  assert.equal(pull2.body.cursor, pull.body.cursor);

  const pullCouple = await get("/api/sync/pull?since=0&limit=5000", c);
  assert.equal(pullCouple.status, 200);
  assert.equal(pullCouple.body.changes.members.length, 2);
  const second = pullCouple.body.changes.members.find((m) => m.display_name === "Dewi (Demo)");
  assert.ok(second);
  assert.equal(second.user_id, undefined);
  assert.equal(second.username, undefined);

  // ---- Unrelated spaces untouched ----
  const unrelMe = await srv.raw("GET", "/api/me", { cookie: demo.cookie, ledger: state.unrelated.id });
  assert.equal(unrelMe.status, 200);
  const unrelTx = await get("/api/transactions?limit=500", state.unrelated.id);
  assert.equal(unrelTx.body.items.length, 1);
  assert.equal(unrelTx.body.items[0].id, state.unrelated.txId);
  assert.equal(Number(srv.db.prepare("SELECT version FROM ledgers WHERE id = ?").get(state.unrelated.id).version), state.unrelated.ledgerVersion);
  assert.notEqual(state.unrelated.id, state.spaces.business);

  const otherMe = await srv.raw("GET", "/api/me", { cookie: state.other.cookie });
  assert.equal(otherMe.status, 200);
  assert.deepEqual(otherMe.body.spaces.map((s) => s.name), ["Pribadi", "Rumah Nyata"]);
  const otherTx = await srv.raw("GET", "/api/transactions?limit=500", { cookie: state.other.cookie, ledger: state.otherSpace.id });
  assert.equal(otherTx.body.items.length, 1);
  assert.equal(otherTx.body.items[0].id, state.otherSpace.txId);
});

test("approval, review and seen flows work on seeded rows", async () => {
  const demo = state.demo;
  const b = state.spaces.business;
  const post = (p, body, ledger) => srv.raw("POST", p, { cookie: demo.cookie, ledger, body });

  // Owner approves one pending manager transaction and rejects the other.
  const approved = await post("/api/approvals/" + state.pendingIds[0] + "/approve", {}, b);
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.transaction.approval_status, "approved");
  assert.equal(approved.body.transaction.approved_by, srv.db.prepare("SELECT id FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(b, demo.userId).id);

  const rejected = await post("/api/approvals/" + state.pendingIds[1] + "/reject", { reason: "Stok belum dibutuhkan" }, b);
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  assert.equal(rejected.body.transaction.approval_status, "rejected");
  assert.equal(rejected.body.transaction.rejection_reason, "Stok belum dibutuhkan");

  const after = await srv.raw("GET", "/api/approvals", { cookie: demo.cookie, ledger: b });
  assert.equal(after.status, 200);
  assert.equal(after.body.items.filter((t) => t.approval_status === "pending").length, 0);
  assert.equal(after.body.items.filter((t) => t.approval_status === "rejected").length, 2);
  // The approved manager expense now counts in P&L.
  const pnl = await srv.raw("GET", "/api/business/pnl", { cookie: demo.cookie, ledger: b });
  assert.equal(pnl.status, 200);
  assert.ok(pnl.body.expense >= 4_500_000);

  // Couple: owner marks the large second-member transaction as seen -> review list empties.
  const c = state.spaces.couple;
  const seen = await post("/api/transactions/" + state.reviewTxId + "/seen", {}, c);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.ok(seen.body.row.seen_by.includes(srv.db.prepare("SELECT id FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL").get(c, demo.userId).id));
  const reviewAfter = await srv.raw("GET", "/api/review", { cookie: demo.cookie, ledger: c });
  assert.equal(reviewAfter.status, 200);
  assert.equal(reviewAfter.body.items.length, 0);
});

test("default re-run is idempotent and does not duplicate demo data", async () => {
  const user = userRow(state.demo.email);
  const before = {
    seq: changeSeq(),
    spaces: [state.spaces.personal, state.spaces.couple, state.spaces.business],
    live: {},
    versions: {},
    txIds: {},
  };
  for (const [key, id] of Object.entries(state.spaces)) {
    before.live[key] = {
      transactions: dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", id),
      accounts: dbCount("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL", id),
      budgets: dbCount("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL", id),
      assets: dbCount("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ? AND deleted_at IS NULL", id),
      investments: dbCount("SELECT COUNT(*) AS n FROM investments WHERE ledger_id = ? AND deleted_at IS NULL", id),
      journal: dbCount("SELECT COUNT(*) AS n FROM journal_entries WHERE ledger_id = ? AND deleted_at IS NULL", id),
      info: dbCount("SELECT COUNT(*) AS n FROM info_items WHERE ledger_id = ? AND deleted_at IS NULL", id),
      schedule: dbCount("SELECT COUNT(*) AS n FROM schedule_events WHERE ledger_id = ? AND deleted_at IS NULL", id),
    };
    before.versions[key] = Number(srv.db.prepare("SELECT version FROM ledgers WHERE id = ?").get(id).version);
    before.txIds[key] = srv.db.prepare("SELECT id FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY id").all(id).map((r) => r.id);
  }

  const again = seedDemo(srv.db, { user, mode: "all", reset: false, tz: "Asia/Makassar" });
  assert.equal(again.spaces.length, 3);
  for (const s of again.spaces) {
    assert.equal(s.action, "skipped", s.key + " should be skipped");
    assert.match(s.reason, /already seeded/);
  }
  assert.equal(changeSeq(), before.seq, "re-run must not append change_log rows");
  for (const [key, id] of Object.entries(state.spaces)) {
    assert.equal(Number(srv.db.prepare("SELECT version FROM ledgers WHERE id = ?").get(id).version), before.versions[key], key + " ledger version unchanged");
    const live = {
      transactions: dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", id),
      accounts: dbCount("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL", id),
      budgets: dbCount("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL", id),
      assets: dbCount("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ? AND deleted_at IS NULL", id),
      investments: dbCount("SELECT COUNT(*) AS n FROM investments WHERE ledger_id = ? AND deleted_at IS NULL", id),
      journal: dbCount("SELECT COUNT(*) AS n FROM journal_entries WHERE ledger_id = ? AND deleted_at IS NULL", id),
      info: dbCount("SELECT COUNT(*) AS n FROM info_items WHERE ledger_id = ? AND deleted_at IS NULL", id),
      schedule: dbCount("SELECT COUNT(*) AS n FROM schedule_events WHERE ledger_id = ? AND deleted_at IS NULL", id),
    };
    assert.deepEqual(live, before.live[key], key + " counts unchanged");
    const txIds = srv.db.prepare("SELECT id FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY id").all(id).map((r) => r.id);
    assert.deepEqual(txIds, before.txIds[key], key + " transaction ids unchanged");
  }
  // Mode filter re-run also skips.
  const personalOnly = seedDemo(srv.db, { user, mode: "personal", reset: false, tz: "Asia/Makassar" });
  assert.equal(personalOnly.spaces.length, 1);
  assert.equal(personalOnly.spaces[0].action, "skipped");
  assert.equal(changeSeq(), before.seq);
  const me = await srv.raw("GET", "/api/me", { cookie: state.demo.cookie });
  assert.equal(me.body.spaces.length, 4);
});

test("--reset replaces demo data only, keeps unrelated spaces and the personal cash account", async () => {
  const user = userRow(state.demo.email);
  const demo = state.demo;
  const old = { ...state.spaces };
  const oldPersonalIds = JSON.parse(srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ?").get(old.personal, "L:" + DEMO_IDS_KEY).value);
  const oldBusinessIds = JSON.parse(srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ?").get(old.business, "L:" + DEMO_IDS_KEY).value);
  const oldPersonalTx = new Set(oldPersonalIds.transactions);
  const oldPersonalAccounts = oldPersonalIds.accounts.slice();
  const oldPrivePersonal = oldBusinessIds.prive_personal_txs.map((x) => x.id);
  assert.ok(oldPersonalAccounts.length >= 4);
  assert.ok(oldPrivePersonal.length === 3);
  const tunaiId = state.personalTunaiId;

  const summary = seedDemo(srv.db, { user, mode: "all", reset: true, tz: "Asia/Makassar" });
  assert.equal(summary.spaces.length, 3);
  for (const s of summary.spaces) assert.equal(s.action, "reset", s.key + " action");
  const byKey = Object.fromEntries(summary.spaces.map((s) => [s.key, s]));
  state.spaces = { personal: byKey.personal.id, couple: byKey.couple.id, business: byKey.business.id };

  // Personal ledger stays; its default Tunai account is kept and live; demo accounts were replaced.
  assert.equal(state.spaces.personal, old.personal);
  const tunai = srv.db.prepare("SELECT * FROM accounts WHERE id = ?").get(tunaiId);
  assert.ok(tunai && tunai.deleted_at === null, "default Tunai account kept alive");
  for (const id of oldPersonalAccounts) {
    const row = srv.db.prepare("SELECT deleted_at FROM accounts WHERE id = ?").get(id);
    assert.ok(row && row.deleted_at, "old demo account tombstoned: " + id);
  }
  const liveAccounts = srv.db.prepare("SELECT id FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL").all(old.personal).map((r) => r.id);
  assert.equal(liveAccounts.length, 6);
  assert.ok(liveAccounts.includes(tunaiId));
  assert.equal(liveAccounts.filter((id) => oldPersonalAccounts.includes(id)).length, 0);

  for (const id of oldPersonalTx) {
    const row = srv.db.prepare("SELECT deleted_at FROM transactions WHERE id = ?").get(id);
    assert.ok(row && row.deleted_at, "old demo transaction tombstoned");
  }
  const livePersonalTx = srv.db.prepare("SELECT id FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").all(old.personal).map((r) => r.id);
  assert.equal(livePersonalTx.length, state.seedCounts.personal.transactions + 3, "personal tx count restored without duplicates");
  const oldPersonalAll = new Set([...oldPersonalTx, ...oldPrivePersonal]);
  assert.equal(livePersonalTx.filter((id) => oldPersonalAll.has(id)).length, 0, "new personal tx ids");
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 12);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ?", old.personal), 12, "same-month budgets revived, not duplicated");
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM goals WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 3);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 3);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM investments WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 4);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM investment_trades WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 8);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM dca_plans WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 2);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM loans WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 1);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM card_statements WHERE ledger_id = ? AND deleted_at IS NULL", old.personal), 1);

  // Couple and business demo spaces are recreated with new ids; old ledgers and rows are gone.
  assert.notEqual(state.spaces.couple, old.couple);
  assert.notEqual(state.spaces.business, old.business);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM ledgers WHERE id = ?", old.couple), 0);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM ledgers WHERE id = ?", old.business), 0);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?", old.couple), 0);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?", old.business), 0);
  assert.equal(byKey.couple.counts.transactions, state.seedCounts.couple.transactions);
  assert.equal(byKey.business.counts.transactions, state.seedCounts.business.transactions);
  assert.equal(byKey.business.counts.pending_transactions, 2);
  assert.equal(byKey.business.counts.rejected_transactions, 1);
  assert.equal(byKey.couple.counts.members, 2);
  assert.equal(byKey.business.counts.members, 2);

  // Old personal-side Prive mirror transactions were tombstoned; new ones are live.
  for (const id of oldPrivePersonal) {
    const row = srv.db.prepare("SELECT deleted_at FROM transactions WHERE id = ?").get(id);
    assert.ok(row && row.deleted_at, "old Prive mirror tx tombstoned");
  }
  const newPrive = JSON.parse(srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ?").get(state.spaces.business, "L:" + DEMO_IDS_KEY).value).prive_personal_txs;
  assert.equal(newPrive.length, 3);
  for (const item of newPrive) {
    const row = srv.db.prepare("SELECT deleted_at FROM transactions WHERE id = ? AND ledger_id = ?").get(item.id, item.ledger_id);
    assert.ok(row && row.deleted_at === null, "new Prive mirror tx live");
    assert.ok(!oldPrivePersonal.includes(item.id));
  }
  const newBiz = srv.db.prepare("SELECT prive_account_id FROM ledgers WHERE id = ?").get(state.spaces.business);
  assert.equal(newBiz.prive_account_id, tunaiId);
  const newPriveHistory = await srv.raw("GET", "/api/spaces/" + state.spaces.business + "/prive", { cookie: demo.cookie, ledger: state.spaces.business });
  assert.equal(newPriveHistory.status, 200);
  assert.equal(newPriveHistory.body.history.length, 3);

  // Markers re-written on the new spaces.
  for (const id of [state.spaces.personal, state.spaces.couple, state.spaces.business]) {
    const row = srv.db.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ? AND deleted_at IS NULL").get(id, "L:" + DEMO_MARKER_KEY);
    assert.equal(JSON.parse(row.value), "1");
  }

  // Unrelated spaces untouched.
  const unrelTx = srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(state.unrelated.id).n;
  assert.equal(unrelTx, 1);
  assert.equal(Number(srv.db.prepare("SELECT version FROM ledgers WHERE id = ?").get(state.unrelated.id).version), state.unrelated.ledgerVersion);
  const otherTx = srv.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(state.otherSpace.id).n;
  assert.equal(otherTx, 1);

  // API sees the recreated demo spaces and the review item is back.
  const me = await srv.raw("GET", "/api/me", { cookie: demo.cookie });
  assert.equal(me.body.spaces.length, 4);
  assert.deepEqual(me.body.spaces.map((s) => s.name).sort(), ["Demo Bisnis", "Demo Rumah Tangga", "Pribadi", "Usaha Nyata"].sort());
  const review = await srv.raw("GET", "/api/review", { cookie: demo.cookie, ledger: state.spaces.couple });
  assert.equal(review.status, 200);
  assert.equal(review.body.items.length, 1);
  assert.equal(review.body.items[0].note, "Biaya sekolah semester");
  const pull = await srv.raw("GET", "/api/sync/pull?since=0&limit=5000", { cookie: demo.cookie, ledger: state.spaces.couple });
  assert.equal(pull.status, 200);
  assert.equal(pull.body.changes.members.length, 2);
});

test("non-demo personal data is skipped by default and protected from --reset", async () => {
  const real = await srv.register("real", "Real User");
  const r = await refs(real, real.personal);
  const acct = r.accounts[0];
  const cat = r.categories.find((c) => c.kind === "expense");
  const realTx = await pushOp(real, real.personal, "transactions", randomUUID(), {
    kind: "expense", date: real.today, account_id: acct.id, category_id: cat.id,
    amount: 99_000, currency: "IDR", rate_to_base: 1, base_amount: 99_000, member_id: null,
    note: "Real user transaction", tag_ids: [],
  });
  const user = userRow(real.email);

  // Default: personal has non-demo data -> skipped, nothing added.
  const skipped = seedDemo(srv.db, { user, mode: "personal", reset: false, tz: "Asia/Makassar" });
  assert.equal(skipped.spaces.length, 1);
  assert.equal(skipped.spaces[0].action, "skipped");
  assert.match(skipped.spaces[0].reason, /non-demo data/);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", real.personal), 1);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL", real.personal), 1);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ?", real.personal), 0);
  assert.equal(srv.db.prepare("SELECT 1 AS x FROM settings WHERE ledger_id = ? AND id = ?").get(real.personal, "L:" + DEMO_MARKER_KEY), undefined);

  // Reset: refuses to clear a personal space that was not seeded by this tool.
  assert.throws(() => seedDemo(srv.db, { user, mode: "personal", reset: true, tz: "Asia/Makassar" }), /refusing to reset/);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", real.personal), 1);
  assert.equal(srv.db.prepare("SELECT deleted_at FROM transactions WHERE id = ?").get(realTx.id).deleted_at, null);

  // Business mode on the same user still works; it links Prive to the real user's Tunai account
  // and only adds the mirror Prive transactions + categories to personal.
  const biz = seedDemo(srv.db, { user, mode: "business", reset: false, tz: "Asia/Makassar" });
  assert.equal(biz.spaces.length, 1);
  assert.equal(biz.spaces[0].key, "business");
  assert.equal(biz.spaces[0].action, "seeded");
  assert.equal(biz.spaces[0].counts.pending_transactions, 2);
  const bizLedger = srv.db.prepare("SELECT prive_account_id FROM ledgers WHERE id = ?").get(biz.spaces[0].id);
  assert.equal(bizLedger.prive_account_id, acct.id);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", real.personal), 4);
  assert.equal(srv.db.prepare("SELECT deleted_at FROM transactions WHERE id = ?").get(realTx.id).deleted_at, null);
  // Personal still has real data -> personal mode stays skipped (no demo rows added).
  const stillSkipped = seedDemo(srv.db, { user, mode: "personal", reset: false, tz: "Asia/Makassar" });
  assert.equal(stillSkipped.spaces[0].action, "skipped");
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM assets WHERE ledger_id = ?", real.personal), 0);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM budgets WHERE ledger_id = ?", real.personal), 0);
});

test("existing demo-named space is reused and seeded, and reset requires it to be marked or empty", async () => {
  const u = await srv.register("reuse", "Reuse User");
  const created = await srv.raw("POST", "/api/spaces", { cookie: u.cookie, body: { mode: "couple", name: DEMO_SPACE_NAMES.couple } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const manualId = created.body.space.id;
  const user = userRow(u.email);

  // Reuses the existing space instead of creating a second one.
  const seeded = seedDemo(srv.db, { user, mode: "couple", reset: false, tz: "Asia/Makassar" });
  assert.equal(seeded.spaces[0].action, "seeded");
  assert.equal(seeded.spaces[0].id, manualId);
  assert.equal(seeded.spaces[0].counts.members, 2);
  assert.equal(seeded.spaces[0].counts.transactions, 82);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM ledgers WHERE owner_user_id = ? AND name = ? AND deleted_at IS NULL", u.userId, DEMO_SPACE_NAMES.couple), 1);

  // An unmarked, non-empty demo-named space is protected from reset.
  const v = await srv.register("reuse2", "Reuse User 2");
  const manual2 = await srv.raw("POST", "/api/spaces", { cookie: v.cookie, body: { mode: "couple", name: DEMO_SPACE_NAMES.couple } });
  const vId = manual2.body.space.id;
  const vRefs = await refs(v, vId);
  await pushOp(v, vId, "transactions", randomUUID(), {
    kind: "expense", date: v.today, account_id: vRefs.accounts[0].id,
    category_id: vRefs.categories.find((c) => c.kind === "expense").id,
    amount: 10_000, currency: "IDR", rate_to_base: 1, base_amount: 10_000, member_id: null,
    note: "Not demo data", tag_ids: [],
  });
  const vUser = userRow(v.email);
  assert.throws(() => seedDemo(srv.db, { user: vUser, mode: "couple", reset: true, tz: "Asia/Makassar" }), /refusing to reset/);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM ledgers WHERE id = ?", vId), 1);
  assert.equal(dbCount("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL", vId), 1);
});


test("CLI seed-demo: errors, mode filter, --reset, idempotent re-run, existing commands intact", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-demo-cli-"));
  try {
    const dbPath = path.join(dir, "bendahara.db");
    const env = { DATA_DIR: dir, DB_PATH: dbPath, BACKUP_DIR: path.join(dir, "backups"), LOG_LEVEL: "info", RATES_ENABLED: "0", TZ: "Asia/Makassar" };
    const db = openDb(dbPath);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO users (id, username, display_name, email, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("cli-user-1", "cli@example.test", "CLI User", "cli@example.test", hashSecret("password123"), now, now);
    db.close();

    let r = runCli(["seed-demo", "missing@example.test"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /user not found/);

    r = runCli(["seed-demo", "cli@example.test", "--mode", "bogus"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /invalid mode/);

    r = runCli(["seed-demo"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /usage: cli\.js seed-demo/);

    r = runCli(["seed-demo", "cli@example.test", "--wat"], env);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /unknown option/);

    r = runCli([], env);
    assert.equal(r.status, 2);
    for (const c of ["backup", "maintenance", "rates", "reset-password", "sessions revoke", "restore", "vapid-keys", "seed-demo"]) {
      assert.ok(r.stderr.includes(c), "usage still lists " + c);
    }

    // --mode couple: ensures personal exists but seeds only the couple space.
    r = runCli(["seed-demo", "cli@example.test", "--mode", "couple"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Demo Rumah Tangga/);
    assert.match(r.stdout, /mode=couple/);
    assert.match(r.stdout, /"msg":"seed_demo"/);
    let db2 = openDb(dbPath);
    const personal = db2.prepare("SELECT l.id FROM ledgers l JOIN members m ON m.ledger_id = l.id WHERE m.user_id = ? AND l.mode = 'single'").get("cli-user-1");
    assert.ok(personal, "personal space ensured");
    assert.equal(db2.prepare("SELECT 1 AS x FROM settings WHERE ledger_id = ? AND id = ?").get(personal.id, "L:demo_seeded"), undefined);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(personal.id).n, 0);
    const couple = db2.prepare("SELECT l.id FROM ledgers l JOIN members m ON m.ledger_id = l.id WHERE m.user_id = ? AND l.mode = 'household' AND l.name = ?").get("cli-user-1", "Demo Rumah Tangga");
    assert.ok(couple);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM members WHERE ledger_id = ? AND deleted_at IS NULL").get(couple.id).n, 2);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(couple.id).n, 82);
    db2.close();

    // --mode business --reset: seeds business (Prive linked to personal cash).
    r = runCli(["seed-demo", "cli@example.test", "--mode", "business", "--reset"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Demo Bisnis/);
    assert.match(r.stdout, /pending_transactions=2/);
    db2 = openDb(dbPath);
    const biz = db2.prepare("SELECT l.id, l.prive_account_id FROM ledgers l JOIN members m ON m.ledger_id = l.id WHERE m.user_id = ? AND l.mode = 'organisation' AND l.name = ?").get("cli-user-1", "Demo Bisnis");
    assert.ok(biz);
    assert.ok(biz.prive_account_id);
    const priveAcct = db2.prepare("SELECT id, kind FROM accounts WHERE id = ? AND ledger_id = ?").get(biz.prive_account_id, personal.id);
    assert.ok(priveAcct && priveAcct.kind === "cash");
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND approval_status = 'pending'").get(biz.id).n, 2);
    db2.close();

    // --mode=personal (case-insensitive identifier) seeds personal.
    r = runCli(["seed-demo", "CLI@example.test", "--mode=personal"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Pribadi/);
    assert.match(r.stdout, /-> seeded/);
    assert.match(r.stdout, /gamification: activity_days=32/);
    db2 = openDb(dbPath);
    assert.equal(JSON.parse(db2.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ?").get(personal.id, "L:demo_seeded").value), "1");
    const tunai = db2.prepare("SELECT id FROM accounts WHERE ledger_id = ? AND name = 'Tunai' AND deleted_at IS NULL").get(personal.id);
    assert.ok(tunai);
    const oldAccounts = JSON.parse(db2.prepare("SELECT value FROM settings WHERE ledger_id = ? AND id = ?").get(personal.id, "L:demo_ids").value).accounts;
    assert.equal(oldAccounts.length, 5);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n, 6);
    const personalTx = db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n;
    assert.ok(personalTx >= 75 && personalTx <= 90, "personal tx count " + personalTx);
    db2.close();

    // Re-run without --reset: skipped, no duplicate rows.
    r = runCli(["seed-demo", "cli@example.test", "--mode", "personal"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /skipped/);
    assert.match(r.stdout, /already seeded/);
    db2 = openDb(dbPath);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n, personalTx);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n, 6);
    db2.close();

    // --reset: same personal ledger, same Tunai account, new demo rows.
    r = runCli(["seed-demo", "cli@example.test", "--mode", "personal", "--reset"], env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /-> reset/);
    db2 = openDb(dbPath);
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM accounts WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n, 6);
    assert.equal(db2.prepare("SELECT id FROM accounts WHERE ledger_id = ? AND name = 'Tunai' AND deleted_at IS NULL").get(personal.id).id, tunai.id);
    for (const id of oldAccounts) assert.ok(db2.prepare("SELECT deleted_at FROM accounts WHERE id = ?").get(id).deleted_at, "old account tombstoned");
    assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL").get(personal.id).n, personalTx);
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
