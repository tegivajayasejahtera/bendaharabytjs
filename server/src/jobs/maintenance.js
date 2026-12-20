// @ts-check
import fs from "node:fs";
import { withTx } from "../db/db.js";
import { SYNC_ENTITIES } from "../db/entities.js";
import { nowIso, tombstoneRow } from "../db/store.js";
import { receiptPath } from "../api/receipts.js";
import { addDays, todayIn } from "../domain/date.js";

const DAY = 86400000;
/** Tombstones older than this are hard-deleted. */
export const TOMBSTONE_DAYS = 90;
/** Push idempotency records are kept this long (> tombstone horizon). */
export const APPLIED_OPS_DAYS = 120;
/** Audit trail: newest rows kept per ledger, whatever their age. */
export const ACTIVITY_KEEP = 1000;
/** Audit trail: nothing older than this is kept (unless the ledger has fewer than ACTIVITY_KEEP rows). */
export const ACTIVITY_DAYS = 90;

/**
 * Nightly maintenance (SPEC §6.7): purge old tombstones (and their receipt files), advance
 * ledgers.purged_seq, compact change_log, expire applied_ops and old rates, optimise, checkpoint.
 * @param {any} app
 * @param {{now?: Date}} [opts]
 * @returns {{purged: number, filesRemoved: number, opsRemoved: number, logCompacted: number, ratesRemoved: number, activitiesPruned: number}}
 */
export function runMaintenance(app, opts = {}) {
  const { db, cfg, log } = app;
  const now = opts.now || new Date();
  const cutoff = new Date(now.getTime() - TOMBSTONE_DAYS * DAY).toISOString();
  const opsCutoff = new Date(now.getTime() - APPLIED_OPS_DAYS * DAY).toISOString();
  /** @type {string[]} */
  const files = [];
  const stats = { purged: 0, filesRemoved: 0, opsRemoved: 0, logCompacted: 0, ratesRemoved: 0, activitiesPruned: 0 };

  withTx(db, () => {
    // Push delivery dedupe records only need to outlive the reminder windows; prune old records.
    db.prepare("DELETE FROM push_deliveries WHERE sent_at < ?").run(new Date(now.getTime() - 180 * DAY).toISOString());
    const ledgers = /** @type {{id: string}[]} */ (db.prepare("SELECT id FROM ledgers").all());
    for (const { id: ledgerId } of ledgers) {
      // Receipts of hard-deleted transactions would dangle: tombstone them first so clients learn of it.
      const orphans = /** @type {any[]} */ (db.prepare(
        "SELECT id FROM receipts WHERE ledger_id = ? AND deleted_at IS NULL AND tx_id NOT IN (SELECT id FROM transactions WHERE ledger_id = ?)",
      ).all(ledgerId, ledgerId));
      for (const o of orphans) tombstoneRow(db, "receipts", ledgerId, o.id, null, nowIso());

      let maxVersion = 0;
      for (const entity of SYNC_ENTITIES) {
        if (entity === "ledgers" || entity === "members") continue;
        const old = /** @type {any[]} */ (db.prepare(
          "SELECT id, version" + (entity === "receipts" ? ", mime" : "") + " FROM " + entity + " WHERE ledger_id = ? AND deleted_at IS NOT NULL AND deleted_at < ?",
        ).all(ledgerId, cutoff));
        if (!old.length) continue;
        for (const r of old) {
          if (r.version > maxVersion) maxVersion = r.version;
          if (entity === "receipts") files.push(receiptPath(cfg.receiptsDir, ledgerId, r.id, r.mime));
        }
        const del = db.prepare("DELETE FROM " + entity + " WHERE id = ? AND ledger_id = ?");
        const dlog = db.prepare("DELETE FROM change_log WHERE ledger_id = ? AND entity = ? AND row_id = ?");
        for (const r of old) { del.run(r.id, ledgerId); dlog.run(ledgerId, entity, r.id); }
        stats.purged += old.length;
      }
      if (maxVersion > 0) db.prepare("UPDATE ledgers SET purged_seq = MAX(purged_seq, ?) WHERE id = ?").run(maxVersion, ledgerId);

      // Audit retention (migration 004, amendment A6): keep the newest ACTIVITY_KEEP rows and nothing
      // older than ACTIVITY_DAYS. Pruned with a tombstone so clients drop the row on their next pull.
      const activityCut = new Date(now.getTime() - ACTIVITY_DAYS * DAY).toISOString();
      const liveActivities = /** @type {{id: string, created_at: string}[]} */ (db.prepare(
        "SELECT id, created_at FROM activities WHERE ledger_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC",
      ).all(ledgerId));
      const keepActivities = new Set(
        liveActivities.slice(0, ACTIVITY_KEEP).filter((a) => a.created_at >= activityCut).map((a) => a.id),
      );
      for (const a of liveActivities) {
        if (keepActivities.has(a.id)) continue;
        tombstoneRow(db, "activities", ledgerId, a.id, null, nowIso());
        stats.activitiesPruned++;
      }
    }
    // Compact: keep only the newest entry per (ledger, entity, row).
    stats.logCompacted = Number(db.prepare(
      "DELETE FROM change_log WHERE seq < (SELECT MAX(c2.seq) FROM change_log c2 WHERE c2.ledger_id = change_log.ledger_id AND c2.entity = change_log.entity AND c2.row_id = change_log.row_id)",
    ).run().changes);
    stats.opsRemoved = Number(db.prepare("DELETE FROM applied_ops WHERE at < ?").run(opsCutoff).changes);

    // Rates: keep every auto rate for currencies some ledger uses; others only the last 30 days.
    const keep = new Set(["IDR"]);
    for (const s of /** @type {any[]} */ (db.prepare("SELECT value FROM settings WHERE key = 'currencies' AND deleted_at IS NULL").all())) {
      try { for (const c of JSON.parse(s.value)) keep.add(c); } catch { /* ignore bad row */ }
    }
    const rateCut = addDays(todayIn(cfg.tz, now), -30);
    const rows = /** @type {any[]} */ (db.prepare("SELECT DISTINCT code FROM currency_rates WHERE ledger_id = '*' AND date < ?").all(rateCut));
    for (const { code } of rows) {
      if (keep.has(code)) continue;
      stats.ratesRemoved += Number(db.prepare("DELETE FROM currency_rates WHERE ledger_id = '*' AND code = ? AND date < ?").run(code, rateCut).changes);
    }
  });

  for (const f of files) {
    try { fs.rmSync(f, { force: true }); stats.filesRemoved++; } catch { /* already gone */ }
  }
  try { db.exec("PRAGMA optimize"); db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch (e) { log.warn("maintenance_pragma", { err: String(/** @type {Error} */ (e).message) }); }
  log.info("maintenance_done", stats);
  return stats;
}
