// @ts-check
// Notifications API: in-app reminder center + Web Push subscription management.
import { ApiError, badRequest } from "../http/errors.js";
import { sendJson } from "../http/respond.js";
import { nowIso } from "../db/store.js";
import { uuidv7 } from "../domain/uuid.js";
import { ledgerSetting, todayFor } from "./data.js";
import { buildReminders } from "../notifications/reminders.js";
import { pushConfigured, isGoneError } from "../notifications/push.js";
import { buildTestPushPayload } from "../notifications/push-payload.js";

const B64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;

/** @param {unknown} v @param {number} bytes @param {number} [firstByte] */
function validKey(v, bytes, firstByte) {
  if (typeof v !== "string" || v.length === 0 || v.length > 512 || !B64URL_RE.test(v)) return false;
  try {
    const buf = Buffer.from(v, "base64url");
    if (buf.length !== bytes) return false;
    return firstByte === undefined || buf[0] === firstByte;
  } catch {
    return false;
  }
}

/**
 * Validate a Web Push endpoint. Only https is accepted; credentials in the URL, localhost/.local
 * names and raw IP literals are rejected to remove the direct SSRF targets (loopback, RFC1918,
 * link-local). Real push services are public hostnames; DNS-based SSRF remains a documented
 * residual risk (no DNS resolution check here).
 * @param {unknown} endpoint
 */
export function validEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length < 10 || endpoint.length > 2048) return false;
  let u;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  if (host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  return true;
}

/** @param {any} db @param {string} ledgerId */
function ledgerLang(db, ledgerId) {
  try { return ledgerSetting(db, ledgerId, "language", "id") === "en" ? "en" : "id"; } catch { return "id"; }
}

/**
 * @param {import("../http/router.js").Router} router
 * @param {any} app
 */
export function registerNotifications(router, app) {
  const { db, cfg, log } = app;

  // In-app reminder center for the active space (session-authenticated globally).
  router.add("GET", "/api/reminders", (/** @type {any} */ c) => {
    const today = todayFor(db, c.ident.ledgerId, cfg.tz);
    const items = buildReminders(db, {
      ledgerId: c.ident.ledgerId,
      memberId: c.ident.member.id,
      today,
    });
    sendJson(c.res, 200, { items, generated_at: new Date().toISOString() });
  });

  router.add("GET", "/api/notifications/config", (/** @type {any} */ c) => {
    const enabled = pushConfigured(app);
    sendJson(c.res, 200, {
      push_enabled: enabled,
      public_key: enabled ? cfg.vapidPublicKey : null,
    });
  });

  router.add("POST", "/api/notifications/subscribe", async (/** @type {any} */ c) => {
    const body = await c.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Permintaan tidak valid.");
    if (!validEndpoint(body.endpoint)) throw badRequest("Endpoint notifikasi tidak valid.", "endpoint");
    const keys = body.keys;
    if (!keys || typeof keys !== "object" || Array.isArray(keys)) throw badRequest("Kunci langganan wajib diisi.", "keys");
    if (!validKey(keys.p256dh, 65, 4)) throw badRequest("Kunci p256dh tidak valid.", "keys.p256dh");
    if (!validKey(keys.auth, 16)) throw badRequest("Kunci auth tidak valid.", "keys.auth");
    const ua = String(c.req.headers["user-agent"] || "").slice(0, 300);
    const now = nowIso();
    const id = uuidv7();
    db.prepare(
      "INSERT INTO push_subscriptions (id, user_id, ledger_id, endpoint, p256dh, auth, user_agent, created_at, last_used_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL) " +
      "ON CONFLICT(user_id, endpoint) DO UPDATE SET ledger_id = excluded.ledger_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, last_used_at = NULL",
    ).run(id, c.ident.user.id, c.ident.ledgerId, body.endpoint, keys.p256dh, keys.auth, ua, now);
    const row = /** @type {any} */ (db.prepare("SELECT id FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").get(c.ident.user.id, body.endpoint));
    sendJson(c.res, 200, { ok: true, id: row.id });
  });

  router.add("POST", "/api/notifications/unsubscribe", async (/** @type {any} */ c) => {
    const body = await c.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Permintaan tidak valid.");
    if (typeof body.endpoint !== "string" || body.endpoint.length < 10 || body.endpoint.length > 2048) {
      throw badRequest("Endpoint notifikasi tidak valid.", "endpoint");
    }
    const res = db.prepare("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?").run(c.ident.user.id, body.endpoint);
    sendJson(c.res, 200, { ok: true, removed: Number(res.changes) });
  });

  router.add("POST", "/api/notifications/test", async (/** @type {any} */ c) => {
    const push = app.push;
    if (!pushConfigured(app)) {
      throw new ApiError(503, "push_not_configured", "Notifikasi push belum dikonfigurasi di server.");
    }
    const subs = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM push_subscriptions WHERE user_id = ? AND (ledger_id = ? OR ledger_id IS NULL) ORDER BY created_at, id",
    ).all(c.ident.user.id, c.ident.ledgerId));
    if (!subs.length) throw new ApiError(400, "no_subscriptions", "Belum ada perangkat yang berlangganan notifikasi di ruang ini.");
    app.limiter.hit("push_test:" + c.ident.user.id, 60_000);
    const payload = buildTestPushPayload(ledgerLang(db, c.ident.ledgerId));
    let sent = 0;
    let failed = 0;
    let pruned = 0;
    for (const sub of subs) {
      try {
        await push.send(sub, payload);
        sent++;
        db.prepare("UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?").run(nowIso(), sub.id);
      } catch (e) {
        if (isGoneError(e)) {
          db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
          pruned++;
        } else {
          failed++;
          log?.warn?.("push_test_failed", { user: c.ident.user.id, err: String((e && /** @type {Error} */ (e).message) || e) });
        }
      }
    }
    sendJson(c.res, 200, { ok: sent > 0, sent, failed, pruned });
  });
}
