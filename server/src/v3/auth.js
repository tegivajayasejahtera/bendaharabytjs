// @ts-check
// Bendahara v3 auth primitives: password/PIN hashing, session tokens, cookies.
import crypto from "node:crypto";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };
export const SESSION_DAYS = 30;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

/** Hash a password or PIN with scrypt (random salt, versioned string). */
export function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(secret), salt, SCRYPT.keylen, SCRYPT);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** Constant-time verification of a password/PIN against hashSecret output. */
export function verifySecret(secret, stored) {
  if (typeof stored !== "string" || !stored.startsWith("scrypt$")) return false;
  const parts = stored.split("$");
  if (parts.length !== 6) return false;
  const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  let expected;
  try { expected = Buffer.from(parts[5], "base64url"); } catch { return false; }
  let actual;
  try {
    actual = crypto.scryptSync(String(secret), Buffer.from(parts[4], "base64url"), expected.length, { N, r, p, maxmem: SCRYPT.maxmem });
  } catch { return false; }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** @param {string | undefined} header */
export function parseCookies(header) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) { try { out[k] = decodeURIComponent(v); } catch { out[k] = v; } }
  }
  return out;
}

/** @param {import("node:http").IncomingMessage} req */
export function sessionTokenFromRequest(req) {
  const token = parseCookies(req.headers.cookie).bd_session;
  return typeof token === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : null;
}

export const tokenHash = (/** @type {string} */ token) => crypto.createHash("sha256").update(token).digest("hex");

/**
 * Create a session for a user. Returns the raw cookie token once; only its hash is stored.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 * @param {string} [userAgent]
 */
export function createSession(db, userId, userAgent = "") {
  const token = crypto.randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400_000);
  db.prepare("INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, last_used_at, pin_ok_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)")
    .run(id, userId, tokenHash(token), now.toISOString(), expires.toISOString(), now.toISOString(), String(userAgent || "").slice(0, 300));
  return { id, token, expiresAt: expires.toISOString() };
}

/** Look up a live session by raw cookie token; returns session + user row or null. */
export function findSession(db, token) {
  if (!token) return null;
  const now = new Date().toISOString();
  const s = /** @type {any} */ (db.prepare("SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?").get(tokenHash(token), now));
  if (!s) return null;
  const u = /** @type {any} */ (db.prepare("SELECT * FROM users WHERE id = ?").get(s.user_id));
  if (!u) return null;
  return { session: s, user: u };
}

/**
 * Revoke every session of a user (and their org unlock windows).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 * @returns {number} number of revoked sessions
 */
export function revokeAllSessions(db, userId) {
  db.prepare("DELETE FROM space_unlocks WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ?)").run(userId);
  return Number(db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId).changes);
}

/**
 * Revoke every session of a user except one (the current session).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 * @param {string} keepSessionId
 * @returns {number} number of revoked sessions
 */
export function revokeOtherSessions(db, userId, keepSessionId) {
  db.prepare("DELETE FROM space_unlocks WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ? AND id <> ?)").run(userId, keepSessionId);
  return Number(db.prepare("DELETE FROM sessions WHERE user_id = ? AND id <> ?").run(userId, keepSessionId).changes);
}

/**
 * Revoke one session owned by a user. Returns false when the id is unknown or owned by someone else.
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} userId
 * @param {string} sessionId
 * @returns {boolean}
 */
export function revokeSession(db, userId, sessionId) {
  const owned = db.prepare("SELECT id FROM sessions WHERE id = ? AND user_id = ?").get(sessionId, userId);
  if (!owned) return false;
  db.prepare("DELETE FROM space_unlocks WHERE session_id = ?").run(sessionId);
  db.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").run(sessionId, userId);
  return true;
}

/**
 * Find a user by email or username (case-insensitive).
 * @param {import("node:sqlite").DatabaseSync} db
 * @param {string} identifier
 * @returns {any}
 */
export function findUserByIdentifier(db, identifier) {
  const id = String(identifier ?? "").trim().toLowerCase();
  if (!id) return null;
  return db.prepare("SELECT * FROM users WHERE lower(email) = ? OR lower(username) = ?").get(id, id) || null;
}

/** @param {import("node:http").ServerResponse} res */
export function clearSessionCookie(res, cfg) {
  /** @type {string[]} */
  const parts = ["bd_session=", "Path=" + (cfg.basePath || "/"), "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (cfg.cookieSecure) parts.push("Secure");
  appendSetCookie(res, parts.join("; "));
}

/** @param {import("node:http").ServerResponse} res */
export function setSessionCookie(res, cfg, token, maxAgeSeconds = SESSION_DAYS * 86400) {
  /** @type {string[]} */
  const parts = ["bd_session=" + encodeURIComponent(token), "Path=" + (cfg.basePath || "/"), "HttpOnly", "SameSite=Lax", "Max-Age=" + maxAgeSeconds];
  if (cfg.cookieSecure) parts.push("Secure");
  appendSetCookie(res, parts.join("; "));
}

/** @param {import("node:http").ServerResponse} res @param {string} cookie */
function appendSetCookie(res, cookie) {
  const prev = res.getHeader("Set-Cookie");
  if (!prev) res.setHeader("Set-Cookie", cookie);
  else if (Array.isArray(prev)) res.setHeader("Set-Cookie", [...prev, cookie]);
  else res.setHeader("Set-Cookie", [String(prev), cookie]);
}

/** Normalize/validate an email address. */
export function normalizeEmail(raw) {
  const email = String(raw ?? "").trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}
