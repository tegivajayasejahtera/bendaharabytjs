// @ts-check
// v3 auth routes: email/password register/login/logout + app PIN lock.
import fs from "node:fs";
import path from "node:path";
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { withTx } from "../db/db.js";
import { nowIso } from "../db/store.js";
import { uuidv7 } from "../domain/uuid.js";
import { createSession, setSessionCookie, clearSessionCookie, sessionTokenFromRequest, tokenHash, hashSecret, verifySecret, normalizeEmail, SESSION_DAYS, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, revokeOtherSessions, revokeSession } from "../v3/auth.js";
import { createSpace, ensurePersonalSpace, deleteAccountData } from "../v3/spaces.js";

/** In-memory brute-force guard for PIN verification (per session). */
const pinAttempts = new Map();
/** In-memory password login throttle (per email + client address). */
const loginAttempts = new Map();
function clientIp(c) { return String(c.req.socket?.remoteAddress || "local"); }
function loginKey(c, email) { return clientIp(c) + "|" + email; }
/** Bound the attempt maps so arbitrary keys cannot exhaust memory. */
function pruneMap(map, max = 5000) {
  if (map.size <= max) return;
  const now = Date.now();
  for (const [k, v] of map) {
    const resetAt = v && (v.resetAt || v.expiresAtMs);
    if (resetAt && resetAt <= now) map.delete(k);
  }
  while (map.size > max) map.delete(map.keys().next().value);
}
/** Password-confirmation throttle shared by password/PIN/account-delete endpoints (per user). */
function pwdKey(userId) { return "pwd-confirm:" + userId; }
function loginBlocked(key) {
  const a = loginAttempts.get(key);
  if (!a) return false;
  if (a.resetAt <= Date.now()) { loginAttempts.delete(key); return false; }
  return a.count >= 10;
}
function loginFailed(key) {
  const now = Date.now();
  const a = loginAttempts.get(key);
  if (!a || a.resetAt <= now) loginAttempts.set(key, { count: 1, resetAt: now + 10 * 60000 });
  else a.count++;
  pruneMap(loginAttempts);
}

/** @param {any} req */
function ua(req) { const v = req.headers["user-agent"]; return typeof v === "string" ? v.slice(0, 300) : ""; }

/** @param {string} email */
function checkEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) throw badRequest("Email tidak valid.", "email");
  return normalized;
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerV3Auth(router, app) {
  const { db, cfg } = app;

  router.add("POST", "/api/auth/register", async (/** @type {any} */ c) => {
    const body = await c.json();
    // Open registration is deliberately rate-limited per client address: scrypt hashing is CPU-bound.
    app.limiter.consume("register:" + clientIp(c), 40, 10 * 60 * 1000);
    const email = checkEmail(body.email);
    const name = String(body.name ?? "").trim().slice(0, 60);
    if (name.length < 1) throw badRequest("Nama harus diisi.", "name");
    const password = String(body.password ?? "");
    if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) throw badRequest("Kata sandi minimal 8 karakter.", "password");
    const existing = /** @type {any} */ (db.prepare("SELECT 1 AS x FROM users WHERE lower(email) = ? OR lower(username) = ?").get(email, email));
    if (existing) throw new ApiError(409, "email_taken", "Email sudah terdaftar.");
    const now = nowIso();
    const userId = uuidv7();
    const hash = hashSecret(password);
    let space;
    withTx(db, () => {
      db.prepare("INSERT INTO users (id, username, display_name, email, password_hash, created_at, updated_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(userId, email, name, email, hash, now, now, now);
      space = createSpace(db, { userId, memberName: name, mode: "personal", name: "Pribadi", tz: app.cfg.tz, now }).space;
    });
    const sess = createSession(db, userId, ua(c.req));
    setSessionCookie(c.res, app.cfg, sess.token);
    c.log.auth = "register";
    sendJson(c.res, 201, { ok: true, user: { id: userId, email, display_name: name }, space });
  });

  router.add("POST", "/api/auth/login", async (/** @type {any} */ c) => {
    const body = await c.json();
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    const key = loginKey(c, email);
    if (loginBlocked(key)) throw new ApiError(429, "rate_limited", "Terlalu banyak percobaan masuk. Coba lagi dalam 10 menit.");
    const user = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE lower(email) = ? OR lower(username) = ?").get(email, email));
    if (!user || !user.password_hash || !verifySecret(password, user.password_hash)) {
      loginFailed(key);
      throw new ApiError(401, "invalid_credentials", "Email atau kata sandi salah.");
    }
    loginAttempts.delete(key);
    if (!user.email) db.prepare("UPDATE users SET email = ? WHERE id = ?").run(email, user.id);
    ensurePersonalSpace(db, user.id);
    const sess = createSession(db, user.id, ua(c.req));
    setSessionCookie(c.res, app.cfg, sess.token);
    c.log.auth = "login";
    sendJson(c.res, 200, { ok: true, user: { id: user.id, email: user.email || email, display_name: user.display_name } });
  });

  router.add("POST", "/api/auth/logout", (/** @type {any} */ c) => {
    const token = sessionTokenFromRequest(c.req);
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token));
    clearSessionCookie(c.res, app.cfg);
    c.res.writeHead(204, { "Cache-Control": "no-store" });
    c.res.end();
  });

  // ---- account lifecycle: password change, sessions, account deletion ----

  router.add("POST", "/api/auth/password", async (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user || !c.session) throw new ApiError(401, "unauthorized", "Silakan masuk dulu.");
    const body = await c.json();
    const current = String(body.current_password ?? "");
    const next = String(body.new_password ?? "");
    app.limiter.consume(pwdKey(user.id), 10, 10 * 60 * 1000);
    if (!user.password_hash || !verifySecret(current, user.password_hash)) throw new ApiError(401, "invalid_credentials", "Kata sandi saat ini salah.");
    app.limiter.clear(pwdKey(user.id));
    if (next.length < MIN_PASSWORD_LENGTH || next.length > MAX_PASSWORD_LENGTH) throw new ApiError(400, "weak_password", "Kata sandi baru minimal 8 karakter.");
    if (next === current || verifySecret(next, user.password_hash)) throw new ApiError(400, "same_password", "Gunakan kata sandi yang berbeda dari kata sandi saat ini.");
    const now = nowIso();
    const revoked = withTx(db, () => {
      db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(hashSecret(next), now, user.id);
      return revokeOtherSessions(db, user.id, c.session.id);
    });
    c.log.sessions_revoked = revoked;
    sendJson(c.res, 200, { ok: true });
  });

  router.add("GET", "/api/auth/sessions", (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user || !c.session) throw new ApiError(401, "unauthorized", "Silakan masuk dulu.");
    const rows = /** @type {any[]} */ (db.prepare(
      "SELECT id, user_agent, created_at, last_used_at, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC, id DESC"
    ).all(user.id, nowIso()));
    const items = rows.map((s) => ({
      id: s.id,
      current: s.id === c.session.id,
      user_agent: s.user_agent || "",
      created_at: s.created_at,
      last_used_at: s.last_used_at,
      expires_at: s.expires_at,
    }));
    sendJson(c.res, 200, { items, count: items.length });
  });

  router.add("DELETE", "/api/auth/sessions", (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user || !c.session) throw new ApiError(401, "unauthorized", "Silakan masuk dulu.");
    const revoked = withTx(db, () => revokeOtherSessions(db, user.id, c.session.id));
    sendJson(c.res, 200, { ok: true, revoked });
  });

  router.add("DELETE", "/api/auth/sessions/:id", (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user || !c.session) throw new ApiError(401, "unauthorized", "Silakan masuk dulu.");
    const id = String(c.params.id || "");
    if (!revokeSession(db, user.id, id)) throw new ApiError(404, "not_found", "Sesi tidak ditemukan.");
    if (id === c.session.id) clearSessionCookie(c.res, cfg);
    sendJson(c.res, 200, { ok: true });
  });

  router.add("DELETE", "/api/auth/account", async (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user || !c.session) throw new ApiError(401, "unauthorized", "Silakan masuk dulu.");
    const body = await c.json();
    const password = String(body.password ?? "");
    app.limiter.consume(pwdKey(user.id), 10, 10 * 60 * 1000);
    if (!user.password_hash || !verifySecret(password, user.password_hash)) throw new ApiError(401, "invalid_credentials", "Kata sandi salah.");
    app.limiter.clear(pwdKey(user.id));
    if (String(body.confirm ?? "") !== "DELETE") throw badRequest("Ketik DELETE untuk mengonfirmasi penghapusan akun.", "confirm");
    const out = deleteAccountData(db, user.id);
    for (const ledgerId of out.deletedLedgers) {
      try { fs.rmSync(path.join(cfg.receiptsDir, ledgerId), { recursive: true, force: true }); } catch { /* receipt files are best-effort */ }
    }
    clearSessionCookie(c.res, cfg);
    c.log.auth = "delete_account";
    sendJson(c.res, 200, { ok: true });
  });

  router.add("POST", "/api/auth/pin/verify", async (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user) throw new ApiError(401, "unauthorized", "Masuk untuk melanjutkan.");
    if (!user.pin_hash) throw badRequest("PIN belum diatur.", "pin");
    const sessionId = c.session.id;
    const nowMs = Date.now();
    const att = pinAttempts.get(sessionId);
    if (att && att.resetAt > nowMs && att.count >= 5) throw new ApiError(429, "rate_limited", "Terlalu banyak percobaan PIN. Tunggu sebentar, lalu coba lagi.");
    const body = await c.json();
    const pin = String(body.pin ?? "");
    if (!verifySecret(pin, user.pin_hash)) {
      const cur = att && att.resetAt > nowMs ? att : { count: 0, resetAt: nowMs + 5 * 60000 };
      cur.count++; pinAttempts.set(sessionId, cur);
      pruneMap(pinAttempts);
      throw new ApiError(401, "invalid_pin", "PIN salah.");
    }
    pinAttempts.delete(sessionId);
    const now = nowIso();
    db.prepare("UPDATE sessions SET pin_ok_at = ?, last_used_at = ? WHERE id = ?").run(now, now, sessionId);
    c.pinLocked = false;
    sendJson(c.res, 200, { ok: true });
  });

  router.add("POST", "/api/auth/pin", async (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user) throw new ApiError(401, "unauthorized", "Masuk dulu.");
    const body = await c.json();
    const pin = String(body.pin ?? "");
    if (!/^\d{4,6}$/.test(pin)) throw badRequest("PIN harus berisi 4–6 digit.", "pin");
    const password = String(body.password ?? "");
    app.limiter.consume(pwdKey(user.id), 10, 10 * 60 * 1000);
    if (!user.password_hash || !verifySecret(password, user.password_hash)) throw new ApiError(401, "invalid_credentials", "Kata sandi salah.");
    app.limiter.clear(pwdKey(user.id));
    const timeout = Number.isInteger(body.timeout_minutes) && body.timeout_minutes >= 1 && body.timeout_minutes <= 1440 ? body.timeout_minutes : Number(user.pin_timeout_minutes || 5);
    const now = nowIso();
    db.prepare("UPDATE users SET pin_hash = ?, pin_timeout_minutes = ?, updated_at = ? WHERE id = ?").run(hashSecret(pin), timeout, now, user.id);
    db.prepare("UPDATE sessions SET pin_ok_at = ?, last_used_at = ? WHERE id = ?").run(now, now, c.session.id);
    sendJson(c.res, 200, { ok: true, enabled: true, timeout_minutes: timeout });
  });

  router.add("DELETE", "/api/auth/pin", async (/** @type {any} */ c) => {
    const user = c.userRow;
    if (!user) throw new ApiError(401, "unauthorized", "Masuk dulu.");
    const body = await c.json();
    const password = String(body.password ?? "");
    app.limiter.consume(pwdKey(user.id), 10, 10 * 60 * 1000);
    if (!user.password_hash || !verifySecret(password, user.password_hash)) throw new ApiError(401, "invalid_credentials", "Kata sandi salah.");
    app.limiter.clear(pwdKey(user.id));
    db.prepare("UPDATE users SET pin_hash = NULL, updated_at = ? WHERE id = ?").run(nowIso(), user.id);
    sendJson(c.res, 200, { ok: true, enabled: false });
  });
}
