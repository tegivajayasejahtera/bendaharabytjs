// @ts-check
// Periodic reminder push job: scans subscriptions, builds due reminders per user + space,
// dedupes with push_deliveries, sends Web Push and prunes gone subscriptions.
import { buildReminders, PUSH_HORIZON_DAYS } from "../notifications/reminders.js";
import { buildPushPayload } from "../notifications/push-payload.js";
import { pushConfigured, isGoneError } from "../notifications/push.js";
import { ledgerSetting } from "../api/data.js";
import { todayIn } from "../domain/date.js";
import { uuidv7 } from "../domain/uuid.js";

/** How often the reminder push scan runs. */
export const REMINDER_PUSH_INTERVAL_MS = 5 * 60 * 1000;
/** First scan delay after boot so a restart does not wait a full interval. */
export const REMINDER_PUSH_INITIAL_MS = 15 * 1000;

/** @param {any} db @param {string} ledgerId @param {string} fallbackTz @param {Date} now */
function ledgerToday(db, ledgerId, fallbackTz, now) {
  let tz = fallbackTz;
  try {
    const v = ledgerSetting(db, ledgerId, "timezone", fallbackTz);
    if (typeof v === "string" && v) tz = v;
  } catch { /* fall back to server tz */ }
  try { return todayIn(tz, now); } catch { return todayIn(fallbackTz, now); }
}

/** @param {any} db @param {string} ledgerId */
function ledgerLang(db, ledgerId) {
  try { return ledgerSetting(db, ledgerId, "language", "id") === "en" ? "en" : "id"; } catch { return "id"; }
}

/**
 * Run one reminder push scan. Safe to call repeatedly; delivered items dedupe by
 * (user_id, ledgerId:item.id). Never throws for individual send failures.
 * @param {any} app
 * @param {{now?: Date, push?: {enabled?: boolean, send: (sub: any, payload: any) => Promise<any>}}} [opts]
 */
export async function runReminderPush(app, opts = {}) {
  const { db, cfg, log } = app;
  const stats = { skipped: /** @type {string|null} */ (null), users: 0, candidates: 0, sent: 0, delivered: 0, deduped: 0, failed: 0, pruned: 0 };
  const push = opts.push || app.push;
  if (!cfg.pushEnabled || !push?.enabled) {
    stats.skipped = "push_disabled";
    return stats;
  }
  if (!pushConfigured({ ...app, push })) {
    stats.skipped = "push_disabled";
    return stats;
  }
  const now = opts.now instanceof Date ? opts.now : new Date();
  const stamp = now.toISOString();
  const subs = /** @type {any[]} */ (db.prepare("SELECT * FROM push_subscriptions ORDER BY user_id, created_at, id").all());
  if (!subs.length) return stats;

  /** @type {Map<string, {userId: string, ledgerId: string|null}>} */
  const groups = new Map();
  for (const s of subs) {
    const key = s.user_id + "|" + (s.ledger_id || "");
    if (!groups.has(key)) groups.set(key, { userId: s.user_id, ledgerId: s.ledger_id || null });
  }

  for (const g of groups.values()) {
    let ledgerId = g.ledgerId;
    if (!ledgerId) {
      const m = /** @type {any} */ (db.prepare(
        "SELECT ledger_id FROM members WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1",
      ).get(g.userId));
      if (!m) continue;
      ledgerId = m.ledger_id;
    }
    const member = /** @type {any} */ (db.prepare(
      "SELECT id, role FROM members WHERE ledger_id = ? AND user_id = ? AND deleted_at IS NULL",
    ).get(ledgerId, g.userId));
    if (!member) continue;
    const ledger = /** @type {any} */ (db.prepare("SELECT id, mode FROM ledgers WHERE id = ? AND deleted_at IS NULL").get(ledgerId));
    if (!ledger) continue;
    stats.users++;

    let userSubs = /** @type {any[]} */ (db.prepare(
      "SELECT * FROM push_subscriptions WHERE user_id = ? AND (ledger_id = ? OR ledger_id IS NULL) ORDER BY created_at, id",
    ).all(g.userId, ledgerId));
    if (!userSubs.length) continue;

    const today = ledgerToday(db, ledgerId, cfg.tz, now);
    const items = buildReminders(db, { ledgerId, memberId: member.id, today, horizonDays: PUSH_HORIZON_DAYS });
    const lang = ledgerLang(db, ledgerId);

    for (const item of items) {
      stats.candidates++;
      const dedupeKey = ledgerId + ":" + item.id;
      const already = /** @type {any} */ (db.prepare(
        "SELECT 1 AS x FROM push_deliveries WHERE user_id = ? AND dedupe_key = ?",
      ).get(g.userId, dedupeKey));
      if (already) { stats.deduped++; continue; }

      const payload = buildPushPayload(item, lang);
      let ok = 0;
      /** @type {Set<string>} */
      const removed = new Set();
      for (const sub of userSubs) {
        if (removed.has(sub.id)) continue;
        try {
          await push.send(sub, payload);
          ok++;
          stats.sent++;
          try { db.prepare("UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?").run(stamp, sub.id); } catch { /* ignore */ }
        } catch (e) {
          if (isGoneError(e)) {
            db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(sub.id);
            removed.add(sub.id);
            stats.pruned++;
          } else {
            stats.failed++;
            log?.warn?.("push_send_failed", { user: g.userId, kind: item.kind, err: String((e && /** @type {Error} */ (e).message) || e) });
          }
        }
      }
      if (ok > 0) {
        const ins = db.prepare(
          "INSERT OR IGNORE INTO push_deliveries (id, user_id, ledger_id, dedupe_key, kind, sent_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).run(uuidv7(), g.userId, ledgerId, dedupeKey, item.kind, stamp);
        if (Number(ins.changes) > 0) stats.delivered++;
      }
      if (removed.size) userSubs = userSubs.filter((s) => !removed.has(s.id));
    }
  }
  return stats;
}
