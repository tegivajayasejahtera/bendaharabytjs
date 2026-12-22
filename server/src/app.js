// @ts-check
import http from "node:http";
import crypto from "node:crypto";
import { openDb } from "./db/db.js";
import { createLogger } from "./log.js";
import { Router } from "./http/router.js";
import { ApiError, MESSAGES } from "./http/errors.js";
import { sendJson } from "./http/respond.js";
import { readBody } from "./http/multipart.js";
import { serveStatic } from "./http/static.js";
import { createIdentity } from "./identity.js";
import { registerV3Auth } from "./api/v3-auth.js";
import { registerV3Spaces } from "./api/v3-spaces.js";
import { registerV3Features } from "./api/v3-features.js";
import { registerMe } from "./api/me.js";
import { registerSummary } from "./api/summary.js";
import { registerSync } from "./api/sync.js";
import { registerEntities } from "./api/entities.js";
import { registerExtras } from "./api/extras.js";
import { startJobs } from "./jobs/scheduler.js";
import { registerNotifications } from "./api/notifications.js";
import { createPushSender } from "./notifications/push.js";
import { createLimiter } from "./http/ratelimit.js";
import { findSession, sessionTokenFromRequest } from "./v3/auth.js";
import { markActivityDay } from "./v3/spaces.js";

const JSON_LIMIT = 1024 * 1024;
const PREFIX_RE = /^(\/[A-Za-z0-9._~-]+)+$/;
const MULTIPART_PATHS = new Set(["/api/receipts", "/api/import/preview", "/api/scan/receipt", "/api/share"]);

/**
 * Create the application: database, router, HTTP server and (optionally) background jobs.
 * Nothing listens until `listen()` is called.
 * @param {import("./config.js").Config} cfg
 * @param {{log?: ReturnType<typeof createLogger>, jobs?: boolean, pushSender?: {enabled: boolean, send: (sub: any, payload: any) => Promise<any>}}} [opts]
 */
export function createApp(cfg, opts = {}) {
  const log = opts.log || createLogger(cfg.logLevel);
  const db = openDb(cfg.dbPath, { backupDir: cfg.backupDir, log });
  const push = opts.pushSender || createPushSender(cfg);
  if (cfg.pushEnabled && !push.enabled) {
    log.warn("push_setup_failed", { err: push.setupError || "disabled" });
  } else if (!!cfg.vapidPublicKey !== !!cfg.vapidPrivateKey) {
    log.warn("push_config_incomplete", { push_enabled: false });
  }
  /** @type {any} */
  const app = { cfg, db, log, startedAt: Date.now(), jobs: null, limiter: createLimiter(), push };
  const identity = createIdentity(app);
  app.identity = identity;

  const router = new Router();
  router.add("GET", "/healthz", (/** @type {any} */ c) => {
    try {
      db.prepare("SELECT 1").get();
      sendJson(c.res, 200, { ok: true, db: "ok" });
    } catch {
      sendJson(c.res, 503, { ok: false, db: "error" });
    }
  });
  registerV3Auth(router, app);
  registerV3Spaces(router, app);
  registerV3Features(router, app);
  registerMe(router, app);
  registerSummary(router, app);
  registerSync(router, app);
  registerExtras(router, app); // receipts, reports, rates, export, backup (before generic entity routes)
  registerNotifications(router, app); // reminders + push subscriptions (before generic entity routes)
  registerEntities(router, app);

  let prefixWarned = false;

  /** @type {http.RequestListener} */
  async function handle(req, res) {
    const t0 = process.hrtime.bigint();
    const rid = "r-" + crypto.randomBytes(2).toString("hex");
    const method = req.method || "GET";
    /** @type {Record<string, any>} */
    const logExtra = {};
    let rawPath = "/";
    let url;
    try {
      url = new URL(req.url || "/", "http://localhost");
      rawPath = url.pathname;
    } catch {
      sendJson(res, 400, { error: MESSAGES.bad_request, code: "bad_request" });
      return;
    }
    res.setHeader("X-Request-Id", rid);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Permissions-Policy", "geolocation=(), payment=(), usb=()");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");

    const fwd = req.headers["x-forwarded-prefix"];
    if (typeof fwd === "string" && !prefixWarned && PREFIX_RE.test(fwd) && fwd !== cfg.basePath) {
      prefixWarned = true;
      log.warn("prefix_mismatch", { forwarded: fwd, base_path: cfg.basePath });
    }

    // Strip the mount prefix when the request arrives un-stripped (direct access on the loopback port).
    let path = rawPath;
    let stripped = false;
    if (cfg.basePath && (path === cfg.basePath || path.startsWith(cfg.basePath + "/"))) {
      path = path.slice(cfg.basePath.length) || "/";
      stripped = rawPath === cfg.basePath;
    }
    const isApi = path.startsWith("/api/") || path === "/healthz";
    const isAuthPublic = path === "/api/auth/login" || path === "/api/auth/register";
    const isAuthOnly = path.startsWith("/api/auth/");
    /** @type {any} */
    let ident = null;
    /** @type {any} */
    let found = null;
    let pinLocked = false;

    try {
      if (stripped) {
        res.writeHead(308, { Location: cfg.basePath + "/" });
        res.end();
        return;
      }

      // CSRF defence in depth for cookie-authenticated API mutations. Browsers attach Origin on
      // non-GET requests and Sec-Fetch-Site on every request; non-browser clients (CLI/curl) omit
      // both and remain unaffected. SameSite=Lax on the session cookie is the primary barrier.
      if (isApi && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        assertSameOrigin(req);
      }

      if (isApi) {
        if (path !== "/healthz") {
          const token = sessionTokenFromRequest(req);
          found = token ? findSession(db, token) : null;
          if (found) {
            const lastUsed = Date.parse(found.session.last_used_at || 0) || 0;
            const timeoutMs = Number(found.user.pin_timeout_minutes || 5) * 60000;
            pinLocked = !!found.user.pin_hash && (!found.session.pin_ok_at || Date.now() - lastUsed > timeoutMs);
            if (!pinLocked) {
              const now = new Date().toISOString();
              db.prepare("UPDATE sessions SET last_used_at = ? WHERE id = ?").run(now, found.session.id);
              found.session.last_used_at = now;
            }
          }
          if (!found && !isAuthPublic) throw new ApiError(401, "unauthorized", "Masuk untuk melanjutkan.");
          if (found && pinLocked && !isAuthOnly && path !== "/api/me") throw new ApiError(423, "pin_locked", "Aplikasi terkunci. Masukkan PIN.");
          if (!isAuthOnly) {
            const ledgerHeader = req.headers["x-ledger-id"] || req.headers["x-space-id"];
            ident = identity.resolve(found.session, found.user, typeof ledgerHeader === "string" ? ledgerHeader : null);
            const unlockPath = method === "POST" && /^\/api\/spaces\/[^/]+\/unlock$/.test(path);
            if (ident.orgPinRequired && path !== "/api/me" && !unlockPath) {
              throw new ApiError(423, "org_pin_required", "Ruang Bisnis terkunci. Masukkan PIN organisasi.");
            }
            if (!pinLocked && !ident.orgPinRequired) markActivityDay(db, found.user.id, cfg.tz);
          }
        }

        const m = router.match(method === "HEAD" ? "GET" : method, path);
        if (!m) throw new ApiError(404, "not_found");
        if ("methodNotAllowed" in m) throw new ApiError(405, "method_not_allowed");
        if ((method === "POST" || method === "PUT" || method === "PATCH") && path !== "/healthz" && !MULTIPART_PATHS.has(path)) {
          const ct = String(req.headers["content-type"] || "").toLowerCase();
          if (!ct.startsWith("application/json")) throw new ApiError(415, "unsupported_media");
        }
        const c = {
          req, res, url, path, query: url.searchParams, params: m.params, ident, app, log: logExtra,
          session: found ? found.session : null,
          userRow: found ? found.user : null,
          pinLocked,
          /** @returns {Promise<any>} */
          json: async () => {
            const buf = await readBody(req, JSON_LIMIT);
            if (buf.length === 0) return {};
            try { return JSON.parse(buf.toString("utf8")); } catch { throw new ApiError(400, "bad_request", "JSON tidak valid."); }
          },
        };
        await m.handler(c);
      } else {
        if (method !== "GET" && method !== "HEAD") throw new ApiError(405, "method_not_allowed");
        if (!serveStatic(req, res, cfg.webBuildDir, path, { basePath: cfg.basePath })) {
          const wantsHtml = String(req.headers["accept"] || "").includes("text/html");
          if (!(wantsHtml && serveStatic(req, res, cfg.webBuildDir, path, { basePath: cfg.basePath }, true))) {
            throw new ApiError(404, "not_found");
          }
        }
      }
    } catch (e) {
      handleError(e, res, isApi, rid, log, path);
    } finally {
      const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
      if (path !== "/healthz") {
        const fields = {
          id: rid, method, path: rawPath, status: res.statusCode, ms,
          user: found ? (found.user.email || found.user.username) : undefined,
          ledger: ident ? String(ident.ledgerId).slice(0, 8) : undefined,
          ...logExtra,
        };
        if (isApi) log.info("req", fields); else log.debug("req", fields);
      }
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.error("unhandled", { err: String(e && e.message), stack: e && e.stack });
      if (!res.headersSent) sendJson(res, 500, { error: MESSAGES.internal, code: "internal" });
      else res.end();
    });
  });
  server.headersTimeout = 20000;
  server.requestTimeout = 60000;
  server.keepAliveTimeout = 5000;

  return {
    app, server, db, cfg, log,
    /** @returns {Promise<number>} the bound port */
    listen() {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(cfg.port, cfg.host, () => {
          const addr = /** @type {import("node:net").AddressInfo} */ (server.address());
          if (opts.jobs !== false) app.jobs = startJobs(app);
          resolve(addr.port);
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        if (app.jobs) app.jobs.stop();
        server.close(() => {
          try { db.close(); } catch { /* already closed */ }
          resolve(undefined);
        });
        server.closeAllConnections?.();
      });
    },
  };
}

/**
 * Reject cross-site state-changing API requests. Only requests that carry browser provenance
 * headers are checked; callers without Origin/Sec-Fetch-Site (CLI, curl, tests) keep working.
 * @param {http.IncomingMessage} req
 */
function assertSameOrigin(req) {
  const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (site === "cross-site") throw new ApiError(403, "forbidden", "Permintaan lintas situs ditolak.");
  const origin = req.headers.origin;
  if (origin === undefined) return;
  if (typeof origin !== "string" || origin === "null") throw new ApiError(403, "forbidden", "Asal permintaan tidak diizinkan.");
  let parsed;
  try { parsed = new URL(origin); } catch { throw new ApiError(403, "forbidden", "Asal permintaan tidak diizinkan."); }
  const allowed = [];
  if (typeof req.headers.host === "string" && req.headers.host) allowed.push(req.headers.host.split(",")[0].trim().toLowerCase());
  if (typeof req.headers["x-forwarded-host"] === "string" && req.headers["x-forwarded-host"]) allowed.push(req.headers["x-forwarded-host"].split(",")[0].trim().toLowerCase());
  if (!allowed.includes(parsed.host.toLowerCase())) throw new ApiError(403, "forbidden", "Asal permintaan tidak diizinkan.");
}

/**
 * @param {any} e
 * @param {http.ServerResponse} res
 * @param {boolean} isApi
 * @param {string} rid
 * @param {ReturnType<typeof createLogger>} log
 * @param {string} path
 */
function handleError(e, res, isApi, rid, log, path) {
  if (res.headersSent) { res.end(); return; }
  if (e instanceof ApiError) {
    sendJson(res, e.status, { error: e.message, code: e.code, ...(e.details ? { details: e.details } : {}) });
    return;
  }
  log.error("unhandled", { id: rid, path, err: String(e && e.message), stack: e && e.stack });
  sendJson(res, 500, { error: MESSAGES.internal, code: "internal" });
}
