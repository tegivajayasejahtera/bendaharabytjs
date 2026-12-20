// @ts-check
// Web Push sender built on web-push (VAPID). Disabled gracefully when keys are absent.
import * as webpush from "web-push";

export const DEFAULT_VAPID_SUBJECT = "mailto:admin@example.invalid";
/** Upper bound for one push delivery attempt so a slow endpoint cannot stall the job. */
export const PUSH_TIMEOUT_MS = 10_000;

/**
 * True when the app both has keys configured and a usable sender.
 * @param {any} app
 */
export function pushConfigured(app) {
  return !!(app && app.cfg && app.cfg.pushEnabled && app.push && app.push.enabled);
}

/**
 * @param {import("web-push")} wp
 */
export function generateVapidKeys(wp = webpush) {
  return wp.generateVAPIDKeys();
}

/**
 * @param {import("../config.js").Config} cfg
 * @param {{webpush?: any}} [deps] test seam: inject a fake web-push module
 */
export function createPushSender(cfg, deps = {}) {
  const wp = deps.webpush || webpush;
  const subject = cfg.vapidSubject || DEFAULT_VAPID_SUBJECT;
  let enabled = !!(cfg.pushEnabled && cfg.vapidPublicKey && cfg.vapidPrivateKey);
  /** @type {string | null} */
  let setupError = null;
  if (enabled) {
    try {
      wp.setVapidDetails(subject, cfg.vapidPublicKey, cfg.vapidPrivateKey);
    } catch (e) {
      enabled = false;
      setupError = String((e && /** @type {Error} */ (e).message) || e);
    }
  }
  return {
    enabled,
    setupError,
    /**
     * Send one payload to one subscription row or browser PushSubscription-like object.
     * @param {{endpoint: string, p256dh?: string, auth?: string, keys?: {p256dh?: string, auth?: string}}} sub
     * @param {{title: string, body: string, url: string, tag: string}} payload
     * @param {{ttl?: number, urgency?: string}} [opts]
     */
    async send(sub, payload, opts = {}) {
      if (!enabled) {
        const err = /** @type {any} */ (new Error(setupError || "push_not_configured"));
        err.code = "push_not_configured";
        throw err;
      }
      const p256dh = sub.p256dh ?? sub.keys?.p256dh;
      const auth = sub.auth ?? sub.keys?.auth;
      const subscription = { endpoint: sub.endpoint, keys: { p256dh, auth } };
      /** @type {Record<string, any>} */
      const options = { TTL: opts.ttl ?? 86400, timeout: opts.timeoutMs ?? PUSH_TIMEOUT_MS };
      if (opts.urgency) options.urgency = opts.urgency;
      return wp.sendNotification(subscription, JSON.stringify(payload), options);
    },
  };
}

/** True when web-push reports that the subscription is gone (404/410). @param {any} e */
export function isGoneError(e) {
  const status = Number(e?.statusCode ?? e?.status ?? 0);
  return status === 404 || status === 410;
}
