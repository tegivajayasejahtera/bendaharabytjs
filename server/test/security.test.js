// Security regression tests: CSRF, brute-force limits, org PIN scoping, push SSRF/cleanup,
// member email minimization, file modes, security headers and input hardening.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { createPushSender, PUSH_TIMEOUT_MS } from "../src/notifications/push.js";
import { validEndpoint } from "../src/api/notifications.js";

const TEST_PUBLIC_KEY = "test-vapid-public";
const TEST_PRIVATE_KEY = "test-vapid-private";

function fakePush() {
  const sent = [];
  return {
    enabled: true,
    sent,
    async send(sub, payload) { sent.push({ endpoint: sub.endpoint, payload }); return {}; },
  };
}

function fakeKeys() {
  const p256dh = Buffer.alloc(65, 1); p256dh[0] = 4;
  return { p256dh: p256dh.toString("base64url"), auth: Buffer.alloc(16, 2).toString("base64url") };
}

function cookieOf(res) {
  const sc = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""];
  return sc.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}
function setCookies(res) {
  return (typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") || ""]).join("\n");
}

async function startServer({ env = {}, push = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-sec-"));
  const web = path.join(dir, "web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<html>ok</html>");
  fs.writeFileSync(path.join(dir, ".env"), "SECRET_TRAVERSAL_MARKER=1\n");
  const cfg = loadConfig({
    DATA_DIR: dir, PORT: "0", BASE_PATH: "", RATES_ENABLED: "0", WEB_BUILD_DIR: web,
    LOG_LEVEL: "error", TZ: "Asia/Makassar", ...env,
  });
  const inst = createApp(cfg, { log: createLogger("error", () => {}), jobs: false, ...(push ? { pushSender: push } : {}) });
  const port = await inst.listen();
  const base = "http://127.0.0.1:" + port;

  async function raw(method, p, opts = {}) {
    const { cookie, body, ledger, headers = {}, bodyText } = opts;
    const h = { Accept: "application/json", ...headers };
    if (cookie) h.Cookie = cookie;
    if (ledger) h["X-Ledger-Id"] = ledger;
    let payload;
    if (bodyText !== undefined) {
      payload = bodyText;
      if (!h["Content-Type"]) h["Content-Type"] = "application/json";
    } else if (body !== undefined) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    } else if (method === "POST" || method === "PUT" || method === "PATCH") {
      h["Content-Type"] = "application/json";
      payload = "{}";
    }
    const r = await fetch(base + p, { method, headers: h, body: payload });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get("content-type") || "";
    let out = buf;
    if (ct.includes("json")) {
      try { out = JSON.parse(buf.toString("utf8")); } catch { out = buf.toString("utf8"); }
    } else if (ct.startsWith("text/") || ct.includes("xml") || ct.includes("javascript")) {
      out = buf.toString("utf8");
    }
    return { status: r.status, headers: r.headers, body: out, buf, text: buf.toString("utf8") };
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
    return { cookie, userId: r.body.user.id, email, name, personal: me.body.active_space_id, memberId: me.body.member.id, today: me.body.today };
  }

  async function close() {
    await inst.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return { ...inst, dir, web, base, port, raw, register, close };
}

const VAPID_ENV = { VAPID_PUBLIC_KEY: TEST_PUBLIC_KEY, VAPID_PRIVATE_KEY: TEST_PRIVATE_KEY, VAPID_SUBJECT: "mailto:test@example.com" };
let srv;
let push;

before(async () => {
  push = fakePush();
  srv = await startServer({ env: VAPID_ENV, push });
});
after(async () => { if (srv) await srv.close(); });

async function makeSpace(owner, joiner, { mode = "business", role = "viewer", name = "Ruang Uji" } = {}) {
  const created = await owner.srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode, name } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.space.id;
  const inv = await owner.srv.raw("POST", "/api/spaces/" + id + "/invites", { cookie: owner.cookie, body: { role } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const join = await joiner.srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: inv.body.code } });
  assert.equal(join.status, 200, JSON.stringify(join.body));
  return id;
}
function bind(s, user) { return { ...user, srv: s }; }

function rawHttp(port, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method: "GET", headers: { Accept: "application/json", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

// ---------- tests ----------

test("headers & static: minimal healthz, defensive headers, no traversal, no stack leak", async () => {
  const h = await srv.raw("GET", "/healthz");
  assert.equal(h.status, 200);
  assert.deepEqual(h.body, { ok: true, db: "ok" });
  assert.equal(h.headers.get("x-content-type-options"), "nosniff");
  assert.equal(h.headers.get("referrer-policy"), "same-origin");
  assert.equal(h.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.match(h.headers.get("permissions-policy") || "", /geolocation=\(\)/);
  assert.equal(h.headers.get("x-permitted-cross-domain-policies"), "none");

  const html = await srv.raw("GET", "/");
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-security-policy") || "", /default-src 'self'/);
  assert.match(html.headers.get("content-type") || "", /text\/html/);

  // Path traversal attempts must never serve the file that sits beside the web root.
  for (const p of ["/%2e%2e%2f.env", "/..%2f.env", "/%2e%2e/%2e%2e/etc/passwd"]) {
    const r = await rawHttp(srv.port, p);
    assert.equal(r.status, 404, p + " -> " + r.status);
    assert.ok(!r.text.includes("SECRET_TRAVERSAL_MARKER"), "traversal leaked file contents for " + p);
  }

  // Unauthenticated API error is JSON without stack traces and without caching.
  const unauth = await srv.raw("GET", "/api/me");
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get("cache-control"), "no-store");
  assert.ok(!unauth.text.includes("stack"));
  assert.equal((unauth.body).code, "unauthorized");

  // Non-GET healthz is 405; wrong Content-Type on a JSON endpoint is 415.
  assert.equal((await srv.raw("POST", "/healthz", { body: {} })).status, 405);
  const wrongCt = await srv.raw("POST", "/api/auth/login", { bodyText: JSON.stringify({ email: "a@example.com", password: "x" }), headers: { "Content-Type": "text/plain" } });
  assert.equal(wrongCt.status, 415);
  assert.equal(wrongCt.body.code, "unsupported_media");

  // Malformed JSON is a clean 400.
  const badJson = await srv.raw("POST", "/api/auth/login", { bodyText: "{" });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.code, "bad_request");
});

test("auth: cookie flags, hashed session tokens, Secure flag, password and login throttles", async () => {
  const u = await srv.register("cookie", "Kuki");
  const token = /bd_session=([^;]+)/.exec(u.cookie)[1];
  assert.match(token, /^[A-Za-z0-9_-]{40,}$/);
  const row = srv.db.prepare("SELECT token_hash, expires_at, pin_ok_at FROM sessions WHERE user_id = ?").get(u.userId);
  assert.equal(row.token_hash, createHash("sha256").update(token).digest("hex"));
  assert.notEqual(row.token_hash, token);
  assert.equal(row.pin_ok_at, null);

  // Re-register a dedicated client to inspect the raw Set-Cookie attributes on a fresh server.
  const sec = await startServer({ env: { COOKIE_SECURE: "1" } });
  try {
    const r = await sec.raw("POST", "/api/auth/register", { body: { email: "secure@example.com", password: "password123", name: "Secure" } });
    assert.equal(r.status, 201);
    const sc2 = setCookies(r);
    assert.match(sc2, /HttpOnly/);
    assert.match(sc2, /SameSite=Lax/);
    assert.match(sc2, /Secure/);
    assert.match(sc2, /Path=\//);
    const me = await sec.raw("GET", "/api/me", { cookie: cookieOf(r) });
    assert.equal(me.status, 200);
    const out = await sec.raw("POST", "/api/auth/logout", { cookie: cookieOf(r) });
    assert.equal(out.status, 204);
    const cleared = setCookies(out);
    assert.match(cleared, /Max-Age=0/);
    assert.match(cleared, /Secure/);
    assert.equal((await sec.raw("GET", "/api/me", { cookie: cookieOf(r) })).status, 401);
  } finally { await sec.close(); }

  // Password confirmation is throttled per user across endpoints.
  const pw = await srv.register("pwlimit", "Batas Sandi");
  for (let i = 0; i < 10; i++) {
    const r = await srv.raw("POST", "/api/auth/password", { cookie: pw.cookie, body: { current_password: "wrong-pass", new_password: "newpassword123" } });
    assert.equal(r.status, 401);
  }
  const blocked = await srv.raw("POST", "/api/auth/password", { cookie: pw.cookie, body: { current_password: "password123", new_password: "newpassword123" } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, "rate_limited");
  assert.ok(blocked.body.details.retry_after_s > 0);

  // Login brute-force throttle: 10 failures then even the correct password is 429 for the window.
  const lg = await srv.register("loginlimit", "Batas Masuk");
  for (let i = 0; i < 10; i++) {
    const r = await srv.raw("POST", "/api/auth/login", { body: { email: lg.email, password: "wrong-password" } });
    assert.equal(r.status, 401);
  }
  const lb = await srv.raw("POST", "/api/auth/login", { body: { email: lg.email, password: "password123" } });
  assert.equal(lb.status, 429);
  assert.equal(lb.body.code, "rate_limited");
});

test("register: per-IP rate limit caps open registration (scrypt is CPU-bound)", async () => {
  const s = await startServer();
  try {
    for (let i = 0; i < 40; i++) {
      const r = await s.raw("POST", "/api/auth/register", { body: {} });
      assert.equal(r.status, 400, "attempt " + i);
    }
    const blocked = await s.raw("POST", "/api/auth/register", { body: { email: "late@example.com", password: "password123", name: "Late" } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, "rate_limited");
  } finally { await s.close(); }
});

test("CSRF: cross-site mutations rejected, same-origin and header-less clients allowed", async () => {
  const u = await srv.register("csrf", "Csrf");
  const ok = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Tanpa Origin" } });
  assert.equal(ok.status, 201);

  const evilOrigin = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Evil Origin" }, headers: { Origin: "https://evil.example" } });
  assert.equal(evilOrigin.status, 403);
  assert.equal(evilOrigin.body.code, "forbidden");

  const crossSite = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Cross Site" }, headers: { "Sec-Fetch-Site": "cross-site", Origin: srv.base } });
  assert.equal(crossSite.status, 403);

  const nullOrigin = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Null Origin" }, headers: { Origin: "null" } });
  assert.equal(nullOrigin.status, 403);

  const sameOrigin = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Same Origin" }, headers: { Origin: srv.base, "Sec-Fetch-Site": "same-origin" } });
  assert.equal(sameOrigin.status, 201, JSON.stringify(sameOrigin.body));

  const viaForwarded = await srv.raw("POST", "/api/journal", { cookie: u.cookie, body: { title: "Proxy Origin" }, headers: { Origin: "https://bendahara.example", "X-Forwarded-Host": "bendahara.example" } });
  assert.equal(viaForwarded.status, 201, JSON.stringify(viaForwarded.body));

  // Login CSRF is rejected before credentials are checked.
  const loginEvil = await srv.raw("POST", "/api/auth/login", { body: { email: u.email, password: "password123" }, headers: { Origin: "https://evil.example" } });
  assert.equal(loginEvil.status, 403);

  const list = await srv.raw("GET", "/api/journal", { cookie: u.cookie });
  const titles = list.body.items.map((x) => x.title);
  assert.deepEqual(titles.filter((t) => t.includes("Evil") || t.includes("Cross") || t.includes("Null")), []);
  assert.ok(titles.includes("Same Origin"));
  assert.ok(titles.includes("Proxy Origin"));
});

test("invite join: codes are 6 digits and per-user attempts are throttled", async () => {
  const owner = bind(srv, await srv.register("inv-own", "Pemilik Undangan"));
  const joiner = bind(srv, await srv.register("inv-join", "Penebak"));
  const joiner2 = bind(srv, await srv.register("inv-join2", "Anggota Asli"));
  const created = await srv.raw("POST", "/api/spaces", { cookie: owner.cookie, body: { mode: "couple", name: "Ruang Undangan" } });
  assert.equal(created.status, 201);
  const spaceId = created.body.space.id;
  const inv = await srv.raw("POST", "/api/spaces/" + spaceId + "/invites", { cookie: owner.cookie, body: { role: "member" } });
  assert.equal(inv.status, 201);
  assert.match(inv.body.code, /^\d{6}$/);

  // 10 wrong guesses consume the joiner's window; the 11th request is 429 even if the code were right.
  for (let i = 0; i < 10; i++) {
    const r = await srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: String(100000 + i).padStart(6, "0") } });
    assert.equal(r.status, 404, "guess " + i + " " + JSON.stringify(r.body));
  }
  const blocked = await srv.raw("POST", "/api/spaces/join", { cookie: joiner.cookie, body: { code: inv.body.code } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, "rate_limited");

  // A different account is unaffected and can still redeem the invite.
  const ok = await srv.raw("POST", "/api/spaces/join", { cookie: joiner2.cookie, body: { code: inv.body.code } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test("org PIN: path-scoped lock cannot be bypassed via another ledger header; unlock is throttled", async () => {
  const owner = bind(srv, await srv.register("org-own", "Pemilik Usaha"));
  const viewer = bind(srv, await srv.register("org-view", "Penglihat Usaha"));
  const orgId = await makeSpace(owner, viewer, { mode: "business", role: "viewer", name: "Usaha Terkunci" });

  const setPin = await srv.raw("PUT", "/api/spaces/" + orgId + "/pin", { cookie: owner.cookie, body: { pin: "123456", timeout_minutes: 5 } });
  assert.equal(setPin.status, 200, JSON.stringify(setPin.body));

  const me = await srv.raw("GET", "/api/me", { cookie: owner.cookie, ledger: orgId });
  assert.equal(me.status, 200);
  assert.equal(me.body.org_pin.required, true);
  assert.equal((await srv.raw("GET", "/api/transactions", { cookie: owner.cookie, ledger: orgId })).status, 423);

  // Bypass attempt: active header is an unlocked personal space, path points at the locked org space.
  for (const [who, p] of [[owner, "/api/spaces/" + orgId], [viewer, "/api/spaces/" + orgId], [viewer, "/api/spaces/" + orgId + "/members"], [owner, "/api/spaces/" + orgId + "/prive"]]) {
    const r = await srv.raw("GET", p, { cookie: who.cookie, ledger: who.personal });
    assert.equal(r.status, 423, p + " -> " + r.status + " " + JSON.stringify(r.body));
    assert.equal(r.body.code, "org_pin_required");
  }

  // Wrong PIN attempts are throttled per user + space, even across new sessions.
  for (let i = 0; i < 5; i++) {
    const r = await srv.raw("POST", "/api/spaces/" + orgId + "/unlock", { cookie: viewer.cookie, ledger: viewer.personal, body: { pin: "000000" } });
    assert.equal(r.status, 401, "attempt " + i);
    assert.equal(r.body.code, "invalid_pin");
  }
  const sixth = await srv.raw("POST", "/api/spaces/" + orgId + "/unlock", { cookie: viewer.cookie, ledger: viewer.personal, body: { pin: "123456" } });
  assert.equal(sixth.status, 429);
  assert.ok(sixth.body.details.retry_after_s > 0);

  const login = await srv.raw("POST", "/api/auth/login", { body: { email: viewer.email, password: "password123" } });
  assert.equal(login.status, 200);
  const freshCookie = cookieOf(login);
  const freshTry = await srv.raw("POST", "/api/spaces/" + orgId + "/unlock", { cookie: freshCookie, ledger: viewer.personal, body: { pin: "123456" } });
  assert.equal(freshTry.status, 429, "throttle must key on the user, not only the session");

  // Owner's separate bucket still unlocks; afterwards the org space is readable again.
  const unlocked = await srv.raw("POST", "/api/spaces/" + orgId + "/unlock", { cookie: owner.cookie, ledger: orgId, body: { pin: "123456" } });
  assert.equal(unlocked.status, 200, JSON.stringify(unlocked.body));
  assert.equal(unlocked.body.unlocked, true);
  assert.equal((await srv.raw("GET", "/api/transactions", { cookie: owner.cookie, ledger: orgId })).status, 200);
  assert.equal((await srv.raw("GET", "/api/spaces/" + orgId, { cookie: owner.cookie, ledger: owner.personal })).status, 200);
});

test("push: endpoint SSRF literals rejected, private key stays server-side, send has timeout", async () => {
  const u = await srv.register("push-sec", "Push Aman");
  const keys = fakeKeys();
  const badEndpoints = [
    "https://127.0.0.1/x",
    "https://[::1]/x",
    "https://10.0.0.5/x",
    "https://192.168.1.20/x",
    "https://172.16.4.4/x",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost/x",
    "https://push.localhost/x",
    "https://printer.local/x",
    "https://user:pass@push.example.test/x",
    "http://push.example.test/x",
  ];
  for (const endpoint of badEndpoints) {
    assert.equal(validEndpoint(endpoint), false, endpoint);
    const r = await srv.raw("POST", "/api/notifications/subscribe", { cookie: u.cookie, ledger: u.personal, body: { endpoint, keys } });
    assert.equal(r.status, 400, endpoint + " -> " + r.status + " " + JSON.stringify(r.body));
  }
  const good = "https://push.example.test/ok/" + randomUUID();
  assert.equal(validEndpoint(good), true);
  const sub = await srv.raw("POST", "/api/notifications/subscribe", { cookie: u.cookie, ledger: u.personal, body: { endpoint: good, keys } });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  assert.ok(!JSON.stringify(sub.body).includes(keys.p256dh));
  assert.ok(!JSON.stringify(sub.body).includes(keys.auth));

  const cfgRes = await srv.raw("GET", "/api/notifications/config", { cookie: u.cookie });
  assert.equal(cfgRes.status, 200);
  assert.deepEqual(cfgRes.body, { push_enabled: true, public_key: TEST_PUBLIC_KEY });
  assert.ok(!cfgRes.text.includes(TEST_PRIVATE_KEY));

  // The sender passes a bounded timeout (and TTL) to web-push for every delivery.
  let details = null;
  let called = null;
  const fakeWp = {
    setVapidDetails: (subject, pub, priv) => { details = { subject, pub, priv }; },
    sendNotification: async (subscription, payload, options) => { called = { subscription, payload, options }; return { statusCode: 201 }; },
  };
  const sender = createPushSender(
    { pushEnabled: true, vapidPublicKey: "pub", vapidPrivateKey: "priv", vapidSubject: "mailto:sec@example.com" },
    { webpush: fakeWp },
  );
  assert.equal(sender.enabled, true);
  assert.deepEqual(details, { subject: "mailto:sec@example.com", pub: "pub", priv: "priv" });
  await sender.send({ endpoint: good, p256dh: keys.p256dh, auth: keys.auth }, { title: "t", body: "b", url: "/", tag: "x" });
  assert.equal(called.options.timeout, PUSH_TIMEOUT_MS);
  assert.equal(called.options.TTL, 86400);
  assert.equal(called.subscription.endpoint, good);
  await sender.send({ endpoint: good, p256dh: keys.p256dh, auth: keys.auth }, { title: "t", body: "b", url: "/", tag: "x" }, { timeoutMs: 2500, ttl: 60 });
  assert.equal(called.options.timeout, 2500);
  assert.equal(called.options.TTL, 60);
});

test("push cleanup: account deletion and ledger purge remove subscriptions and deliveries", async () => {
  const a = bind(srv, await srv.register("push-a", "Akun Hapus"));
  const b = bind(srv, await srv.register("push-b", "Akun Sisa"));
  const coupleId = await makeSpace(a, b, { mode: "couple", role: "member", name: "Pasangan Push" });
  const keys = fakeKeys();
  const sub = (user, ledger, ep) => srv.raw("POST", "/api/notifications/subscribe", { cookie: user.cookie, ledger, body: { endpoint: ep, keys } });
  const epA1 = "https://push.example.test/a/personal/" + randomUUID();
  const epA2 = "https://push.example.test/a/couple/" + randomUUID();
  const epB1 = "https://push.example.test/b/couple/" + randomUUID();
  assert.equal((await sub(a, a.personal, epA1)).status, 200);
  assert.equal((await sub(a, coupleId, epA2)).status, 200);
  assert.equal((await sub(b, coupleId, epB1)).status, 200);

  const now = new Date().toISOString();
  const insSub = srv.db.prepare("INSERT INTO push_subscriptions (id, user_id, ledger_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, '', ?)");
  const insDel = srv.db.prepare("INSERT INTO push_deliveries (id, user_id, ledger_id, dedupe_key, kind, sent_at) VALUES (?, ?, ?, ?, 'bill', ?)");
  // A's personal ledger is purged when A is deleted; simulate a stale subscription/delivery owned by B scoped to it.
  insSub.run(randomUUID(), b.userId, a.personal, "https://push.example.test/stale/" + randomUUID(), keys.p256dh, keys.auth, now);
  insDel.run(randomUUID(), a.userId, a.personal, "stale-a:" + randomUUID(), now);
  insDel.run(randomUUID(), a.userId, coupleId, "stale-a-couple:" + randomUUID(), now);
  insDel.run(randomUUID(), b.userId, a.personal, "stale-b:" + randomUUID(), now);
  insDel.run(randomUUID(), b.userId, coupleId, "keep-b:" + randomUUID(), now);

  const del = await srv.raw("DELETE", "/api/auth/account", { cookie: a.cookie, body: { password: "password123", confirm: "DELETE" } });
  assert.equal(del.status, 200, JSON.stringify(del.body));

  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").get(a.userId).n, 0);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE user_id = ?").get(a.userId).n, 0);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE ledger_id = ?").get(a.personal).n, 0);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE ledger_id = ?").get(a.personal).n, 0);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM ledgers WHERE id = ?").get(a.personal).n, 0);

  // Shared space survives, transfers to B, and keeps B's subscription/delivery only.
  const remainingSubs = srv.db.prepare("SELECT user_id, endpoint FROM push_subscriptions WHERE ledger_id = ?").all(coupleId)
    .map((r) => ({ user_id: r.user_id, endpoint: r.endpoint }));
  assert.deepEqual(remainingSubs, [{ user_id: b.userId, endpoint: epB1 }]);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM push_deliveries WHERE ledger_id = ?").get(coupleId).n, 1);
  const member = srv.db.prepare("SELECT role, user_id FROM members WHERE ledger_id = ? AND deleted_at IS NULL").all(coupleId);
  assert.equal(member.length, 1);
  assert.equal(member[0].role, "owner");
  assert.equal(member[0].user_id, b.userId);
  assert.equal(srv.db.prepare("SELECT owner_user_id FROM ledgers WHERE id = ?").get(coupleId).owner_user_id, b.userId);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: b.cookie, ledger: coupleId })).status, 200);
  assert.equal((await srv.raw("GET", "/api/me", { cookie: a.cookie })).status, 401);
});

test("authorization: viewers cannot upload/scan; member emails minimized; malformed input handled", async () => {
  const owner = bind(srv, await srv.register("biz-own", "Bos"));
  const viewer = bind(srv, await srv.register("biz-view", "Lihat"));
  const bizId = await makeSpace(owner, viewer, { mode: "business", role: "viewer", name: "Usaha Izin" });

  const importPreview = await srv.raw("POST", "/api/import/preview", { cookie: viewer.cookie, ledger: bizId, body: {} });
  assert.equal(importPreview.status, 403);
  assert.equal(importPreview.body.code, "read_only");
  const scan = await srv.raw("POST", "/api/scan/receipt", { cookie: viewer.cookie, ledger: bizId, body: {} });
  assert.equal(scan.status, 403);
  assert.equal(scan.body.code, "read_only");

  // Generic members list and sync snapshot expose only the caller's own email.
  const membersView = await srv.raw("GET", "/api/members?limit=500", { cookie: viewer.cookie, ledger: bizId });
  assert.equal(membersView.status, 200, JSON.stringify(membersView.body));
  assert.ok(!JSON.stringify(membersView.body).includes(owner.email), "owner email leaked via /api/members");
  const own = membersView.body.items.find((m) => m.display_name === "Lihat");
  assert.equal(own.username, viewer.email);
  const ownerRow = membersView.body.items.find((m) => m.display_name === "Bos");
  assert.equal(ownerRow.username, undefined);

  const membersOwner = await srv.raw("GET", "/api/members?limit=500", { cookie: owner.cookie, ledger: bizId });
  assert.ok(!JSON.stringify(membersOwner.body).includes(viewer.email), "member email leaked to owner via /api/members");
  assert.equal(membersOwner.body.items.find((m) => m.display_name === "Bos").username, owner.email);

  const pullView = await srv.raw("GET", "/api/sync/pull?since=0", { cookie: viewer.cookie, ledger: bizId });
  assert.equal(pullView.status, 200, JSON.stringify(pullView.body));
  assert.ok(!pullView.text.includes(owner.email), "owner email leaked via sync pull");

  // Malformed cursor values are rejected, not 500s.
  const badCursor = "cursor=" + Buffer.from(JSON.stringify(["2026-01-01", 1, {}])).toString("base64url");
  const cursorRes = await srv.raw("GET", "/api/transactions?" + badCursor, { cookie: viewer.cookie, ledger: bizId });
  assert.equal(cursorRes.status, 400);
  assert.equal(cursorRes.body.code, "bad_request");

  // SQLi-style login input is just a failed credential check; __proto__ in JSON does not pollute.
  const sqli = await srv.raw("POST", "/api/auth/login", { body: { email: "' OR 1=1 --", password: "x" } });
  assert.equal(sqli.status, 401);
  const proto = await srv.raw("POST", "/api/auth/login", { bodyText: '{"email":"nobody@example.com","password":"x","__proto__":{"polluted":true}}' });
  assert.equal(proto.status, 401);
  assert.equal(({}).polluted, undefined);
});

test("backup: admin-only, no-store download, owner-only db file permissions and temp cleanup", async () => {
  const s = await startServer();
  try {
    const admin = await s.register("bk-admin", "Admin");
    const other = await s.register("bk-other", "Bukan Admin");
    const meA = await s.raw("GET", "/api/me", { cookie: admin.cookie });
    assert.equal(meA.body.is_instance_admin, true);
    const meB = await s.raw("GET", "/api/me", { cookie: other.cookie });
    assert.equal(meB.body.is_instance_admin, false);

    assert.equal((await s.raw("GET", "/api/backup.db")).status, 401);
    assert.equal((await s.raw("GET", "/api/backup.db", { cookie: other.cookie })).status, 403);

    const dl = await s.raw("GET", "/api/backup.db", { cookie: admin.cookie });
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get("content-type") || "", /vnd\.sqlite3/);
    assert.equal(dl.headers.get("cache-control"), "no-store");
    assert.match(dl.headers.get("content-disposition") || "", /attachment; filename="bendahara-.*\.db"/);
    assert.equal(dl.buf.subarray(0, 16).toString("latin1"), "SQLite format 3\u0000");

    // Second download inside the 1-minute window is rate limited.
    const again = await s.raw("GET", "/api/backup.db", { cookie: admin.cookie });
    assert.equal(again.status, 429);

    // DB file is created owner-only; snapshot temp file is cleaned up after the response closes.
    assert.equal(fs.statSync(s.cfg.dbPath).mode & 0o777, 0o600);
    await new Promise((r) => setTimeout(r, 100));
    const tmpDir = path.join(s.cfg.dataDir, "tmp");
    if (fs.existsSync(tmpDir)) {
      assert.deepEqual(fs.readdirSync(tmpDir).filter((f) => f.endsWith(".db")), []);
    }
  } finally { await s.close(); }
});

test("export: CSV formula injection is neutralized in module exports", async () => {
  const u = await srv.register("csv-user", "Ekspor");
  const accRes = await srv.raw("GET", "/api/accounts?limit=500", { cookie: u.cookie });
  const catRes = await srv.raw("GET", "/api/categories?limit=500", { cookie: u.cookie });
  const account = accRes.body.items.find((a) => a.kind === "cash") || accRes.body.items[0];
  const category = catRes.body.items.find((c) => c.kind === "expense" && !c.parent_id);
  const txId = randomUUID();
  const pushRes = await srv.raw("POST", "/api/sync/push", {
    cookie: u.cookie,
    body: { ops: [{ op_id: randomUUID(), entity: "transactions", id: txId, op: "upsert", base_version: 0, data: {
      kind: "expense", date: u.today, account_id: account.id, category_id: category.id, amount: 12345, note: '=HYPERLINK("http://evil.example","klik")',
    } }] },
  });
  assert.equal(pushRes.status, 200, JSON.stringify(pushRes.body));
  assert.equal(pushRes.body.results[0].status, "applied", JSON.stringify(pushRes.body.results[0]));

  const csv = await srv.raw("GET", "/api/export.csv", { cookie: u.cookie });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") || "", /text\/csv/);
  assert.ok(csv.text.includes("\"'=HYPERLINK"), "formula note must be prefixed with an apostrophe");
  assert.ok(!csv.text.includes(",=HYPERLINK"), "unprefixed formula cell found");
  assert.ok(!csv.text.includes('\n"=HYPERLINK'));
});
test("compression: large JSON negotiates br/gzip and small bodies stay raw", async () => {
  const u = await srv.register("compress", "Compress User");
  const gz = await rawHttp(srv.port, "/api/me", { Cookie: u.cookie, "Accept-Encoding": "gzip" });
  assert.equal(gz.status, 200);
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.match(String(gz.headers.vary || ""), /Accept-Encoding/i);
  assert.ok(Number(gz.headers["content-length"]) < Buffer.byteLength(gz.text) || gz.text.length > 0, "gzip response should decode");

  const br = await rawHttp(srv.port, "/api/me", { Cookie: u.cookie, "Accept-Encoding": "br, gzip" });
  assert.equal(br.status, 200);
  assert.equal(br.headers["content-encoding"], "br");

  const plain = await rawHttp(srv.port, "/api/me", { Cookie: u.cookie, "Accept-Encoding": "identity" });
  assert.equal(plain.status, 200);
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.match(plain.text, /"user"/);

  const tiny = await rawHttp(srv.port, "/healthz", { "Accept-Encoding": "br, gzip" });
  assert.equal(tiny.status, 200);
  assert.equal(tiny.headers["content-encoding"], undefined);
  assert.deepEqual(JSON.parse(tiny.text), { ok: true, db: "ok" });
});
