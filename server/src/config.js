// @ts-check
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root. */
export const REPO_ROOT = path.resolve(here, "..", "..");

/**
 * @typedef {object} Config
 * @property {string} host
 * @property {number} port
 * @property {string} basePath          "" or "/bendahara-v3" (no trailing slash)
 * @property {string} appName
 * @property {string} dataDir
 * @property {string} dbPath
 * @property {string} receiptsDir
 * @property {string} backupDir
 * @property {string} webBuildDir
 * @property {string} tz
 * @property {string} ratesUrl
 * @property {string} ratesBiUrl       Bank Indonesia JISDOR webservice base (no trailing slash)
 * @property {string} ratesBiUserAgent UA sent to bi.go.id
 * @property {string} ratesProvider     default provider id (RATES_PROVIDER, validated at use)
 * @property {boolean} ratesEnabled
 * @property {string} logLevel
 * @property {string} appVersion
 * @property {boolean} cookieSecure
 * @property {boolean} pushEnabled
 * @property {string} vapidPublicKey
 * @property {string} vapidPrivateKey
 * @property {string} vapidSubject
 */

/** @param {string} h */
export function isLoopback(h) {
  const x = String(h || "").toLowerCase();
  return x === "localhost" || x === "::1" || x === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(x);
}

/** @param {string | undefined} p */
export function normalizeBasePath(p) {
  let s = String(p ?? "/bendahara-v3").trim();
  if (s === "" || s === "/") return "";
  if (!s.startsWith("/")) s = "/" + s;
  return s.replace(/\/+$/, "");
}

/**
 * Build the configuration from environment variables. Throws when HOST is not loopback,
 * unless ALLOW_REMOTE_BIND=1 and HOST is a wildcard address (0.0.0.0 / ::) for containers.
 * @param {Record<string, string | undefined>} [env]
 * @returns {Config}
 */
export function loadConfig(env = process.env) {
  const host = env.HOST || "127.0.0.1";
  const wildcard = host === "0.0.0.0" || host === "::" || host === "[::]";
  if (!isLoopback(host) && !(env.ALLOW_REMOTE_BIND === "1" && wildcard)) {
    throw new Error("HOST must be a loopback address (got " + host + "); set ALLOW_REMOTE_BIND=1 only in a container/reverse-proxy setup to allow 0.0.0.0 or ::");
  }
  const dataDir = path.resolve(env.DATA_DIR || path.join(REPO_ROOT, "server", "data"));
  const port = Number(env.PORT ?? 8099);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT is invalid");
  return {
    host,
    port,
    basePath: normalizeBasePath(env.BASE_PATH),
    appName: env.APP_NAME || "Bendahara v3",
    dataDir,
    dbPath: path.resolve(env.DB_PATH || path.join(dataDir, "bendahara.db")),
    receiptsDir: path.resolve(env.RECEIPTS_DIR || path.join(dataDir, "receipts")),
    backupDir: path.resolve(env.BACKUP_DIR || path.join(dataDir, "backups")),
    webBuildDir: path.resolve(env.WEB_BUILD_DIR || path.join(REPO_ROOT, "web", "build")),
    tz: env.TZ || "Asia/Makassar",
    ratesUrl: env.RATES_URL || "https://open.er-api.com/v6/latest/USD",
    ratesBiUrl: (env.RATES_BI_URL || "https://www.bi.go.id/biwebservice/wskursbi.asmx").replace(/\/+$/, ""),
    ratesBiUserAgent: env.RATES_BI_UA || "Bendahara/3.0",
    ratesProvider: (env.RATES_PROVIDER || "bi").trim().toLowerCase(),
    ratesEnabled: (env.RATES_ENABLED ?? "1") !== "0",
    logLevel: env.LOG_LEVEL || "info",
    appVersion: env.APP_VERSION || "3.0.0+dev",
    cookieSecure: env.COOKIE_SECURE === "1",
    // Web Push (VAPID): optional. Without both keys push is disabled and in-app reminders still work.
    pushEnabled: !!((env.VAPID_PUBLIC_KEY || "").trim() && (env.VAPID_PRIVATE_KEY || "").trim()),
    vapidPublicKey: (env.VAPID_PUBLIC_KEY || "").trim(),
    vapidPrivateKey: (env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: (env.VAPID_SUBJECT || "").trim() || "mailto:admin@example.invalid",
  };
}
