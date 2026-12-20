// @ts-check
import { runMaintenance } from "./maintenance.js";
import { fetchWithRetry, hasRatesToday, resolveRatesProvider } from "./rates.js";
import { runReminderPush, REMINDER_PUSH_INTERVAL_MS, REMINDER_PUSH_INITIAL_MS } from "./reminders.js";
/**
 * Milliseconds until the next HH:MM wall-clock time in a time zone (no DST handling needed for
 * Asia/Makassar; for zones with DST the next tick self-corrects because it is recomputed each time).
 * @param {number} hh
 * @param {number} mm
 * @param {string} tz
 * @param {Date} [now]
 */
export function msUntil(hh, mm, tz, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const g = (/** @type {string} */ t) => Number(/** @type {any} */ (parts.find((p) => p.type === t)).value);
  const nowSec = g("hour") * 3600 + g("minute") * 60 + g("second");
  let diff = hh * 3600 + mm * 60 - nowSec;
  if (diff <= 0) diff += 86400;
  return diff * 1000 - now.getMilliseconds();
}

/**
 * Run `fn` every day at HH:MM in `tz`. Returns a stopper. Timers are unref'd.
 * @param {string} name
 * @param {number} hh
 * @param {number} mm
 * @param {string} tz
 * @param {() => unknown} fn
 * @param {{warn: Function}} log
 */
export function daily(name, hh, mm, tz, fn, log) {
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    timer = setTimeout(async () => {
      try { await fn(); } catch (e) { log.warn("job_failed", { job: name, err: String(/** @type {Error} */ (e).message) }); }
      arm();
    }, msUntil(hh, mm, tz));
    timer.unref();
  };
  arm();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/**
 * Run `fn` repeatedly every `intervalMs` (first run after `initialMs`). Returns a stopper; the timer is unref'd.
 * @param {string} name
 * @param {number} intervalMs
 * @param {() => unknown} fn
 * @param {{warn: Function}} log
 * @param {number} [initialMs]
 */
export function periodic(name, intervalMs, fn, log, initialMs = intervalMs) {
  /** @type {NodeJS.Timeout | null} */
  let timer = null;
  let stopped = false;
  const arm = (ms) => {
    if (stopped) return;
    timer = setTimeout(async () => {
      try { await fn(); } catch (e) { log.warn("job_failed", { job: name, err: String(/** @type {Error} */ (e).message) }); }
      arm(intervalMs);
    }, ms);
    timer.unref();
  };
  arm(initialMs);
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/**
 * Start the in-process jobs: daily rate fetch 06:05, a second Bank Indonesia refresh at 12:15 (JISDOR
 * is published around 10:00 WIB, after the early fetch), maintenance 03:40 (household time zone),
 * and the reminder push scan every 5 minutes when Web Push is configured.
 * @param {any} app
 */
export function startJobs(app) {
  /** @type {(() => void)[]} */
  const stops = [];
  let stopped = false;
  const tz = app.cfg.tz;
  stops.push(daily("maintenance", 3, 40, tz, () => runMaintenance(app), app.log));
  if (app.cfg.ratesEnabled) {
    stops.push(daily("rates", 6, 5, tz, () => fetchWithRetry(app, undefined, () => stopped), app.log));
    // BI's JISDOR for the day is published after the 06:05 fetch, so the default provider gets a
    // second, late-morning refresh; other providers are left alone (their 06:05 fetch is enough).
    stops.push(daily("rates-bi", 12, 15, tz, () => {
      if (resolveRatesProvider(app.cfg, app.db).id !== "bi") return undefined;
      return fetchWithRetry(app, undefined, () => stopped);
    }, app.log));
    // On startup: fetch right away when there is no rate for today yet.
    if (!hasRatesToday(app)) app.ratesStartup = fetchWithRetry(app, undefined, () => stopped);
  }
  if (app.cfg.pushEnabled) {
    stops.push(periodic("reminders", REMINDER_PUSH_INTERVAL_MS, () => runReminderPush(app), app.log, REMINDER_PUSH_INITIAL_MS));
  }
  return { stop() { stopped = true; for (const s of stops) s(); } };
}
