// @ts-check
/**
 * Maintenance CLI:
 *   node src/cli.js backup <dest.db>                 consistent snapshot (same as ops/snapshot.mjs)
 *   node src/cli.js maintenance                      run the nightly purge now
 *   node src/cli.js rates                            fetch rates now
 *   node src/cli.js reset-password <email|username> <new-password>
 *   node src/cli.js sessions revoke <email|username>
 *   node src/cli.js restore <backup.db>              stop the server first!
 *   node src/cli.js vapid-keys                       print freshly generated Web Push VAPID keys (does not write .env)
 *   node src/cli.js seed-demo <email-or-username> [--mode all|personal|couple|business] [--reset]
 *                                                    seed synthetic demo data for an existing user
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { REPO_ROOT, loadConfig } from "./config.js";
import { openDb, snapshotTo, withTx } from "./db/db.js";
import { nowIso } from "./db/store.js";
import { createLogger } from "./log.js";
import { runMaintenance } from "./jobs/maintenance.js";
import { fetchRates } from "./jobs/rates.js";
import { hashSecret, findUserByIdentifier, revokeAllSessions, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from "./v3/auth.js";
import { restoreDatabase } from "./v3/restore.js";
import { generateVapidKeys, DEFAULT_VAPID_SUBJECT } from "./notifications/push.js";
import { seedDemo, parseSeedDemoArgs, formatSummary } from "./demo/seed.js";

const envFile = path.join(REPO_ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const cfg = loadConfig(process.env);
const log = createLogger(cfg.logLevel);
const [cmd, ...rest] = process.argv.slice(2);
const USAGE = "usage: cli.js backup <dest.db> | maintenance | rates | reset-password <email-or-username> <new-password> | sessions revoke <email-or-username> | restore <backup.db> | vapid-keys | seed-demo <email-or-username> [--mode all|personal|couple|business] [--reset]";

/** @param {string} message @returns {never} */
function fail(message) { throw new Error(message); }

try {
  if (cmd === "vapid-keys") {
    const keys = generateVapidKeys();
    console.log("VAPID_PUBLIC_KEY=" + keys.publicKey);
    console.log("VAPID_PRIVATE_KEY=" + keys.privateKey);
    console.log("VAPID_SUBJECT=" + DEFAULT_VAPID_SUBJECT);
  } else if (cmd === "restore") {
    if (!rest[0]) fail("usage: cli.js restore <backup.db>");
    // The CLI cannot tell whether the server is running; it only prints this guidance.
    console.error("Penting: hentikan server Bendahara dulu sebelum menjalankan restore.");
    const out = restoreDatabase({ source: rest[0], dbPath: cfg.dbPath, backupDir: cfg.backupDir });
    log.info("restore_ok", { target: out.target, previous_backup: out.previous_backup, bytes: out.bytes });
  } else if (cmd === "backup" || cmd === "maintenance" || cmd === "rates" || cmd === "reset-password" || cmd === "sessions" || cmd === "seed-demo") {
    const db = openDb(cfg.dbPath, { backupDir: cfg.backupDir, log });
    const app = { db, cfg, log };
    try {
      if (cmd === "backup") {
        const dest = rest[0];
        if (!dest) fail("usage: cli.js backup <dest.db>");
        snapshotTo(db, path.resolve(dest));
        const check = /** @type {any} */ (new DatabaseSync(path.resolve(dest), { readOnly: true }).prepare("PRAGMA integrity_check").get());
        if (check.integrity_check !== "ok") throw new Error("integrity_check failed on the copy");
        log.info("backup_ok", { dest: path.resolve(dest), bytes: fs.statSync(path.resolve(dest)).size });
      } else if (cmd === "maintenance") {
        runMaintenance(app);
      } else if (cmd === "rates") {
        try {
          await fetchRates(app);
        } catch (e) {
          // Manual provider: no automatic fetch by design, not an error for the CLI.
          if (/** @type {any} */ (e)?.code === "manual_provider") log.warn("rates_skipped", { reason: "manual" });
          else throw e;
        }
      } else if (cmd === "reset-password") {
        const [identifier, newPassword] = rest;
        if (!identifier || !newPassword) fail("usage: cli.js reset-password <email-or-username> <new-password>");
        if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
          fail("new password must be " + MIN_PASSWORD_LENGTH + "-" + MAX_PASSWORD_LENGTH + " characters");
        }
        const user = findUserByIdentifier(db, identifier);
        if (!user) fail("user not found: " + identifier);
        const now = nowIso();
        const revoked = withTx(db, () => {
          db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(hashSecret(newPassword), now, user.id);
          return revokeAllSessions(db, user.id);
        });
        // Never echo the new password.
        log.info("password_reset", { user: user.email || user.username, sessions_revoked: revoked });
      } else if (cmd === "sessions") {
        if (rest[0] !== "revoke" || !rest[1]) fail("usage: cli.js sessions revoke <email-or-username>");
        const user = findUserByIdentifier(db, rest[1]);
        if (!user) fail("user not found: " + rest[1]);
        const revoked = withTx(db, () => revokeAllSessions(db, user.id));
        log.info("sessions_revoked", { user: user.email || user.username, revoked });
      } else if (cmd === "seed-demo") {
        const opts = parseSeedDemoArgs(rest);
        const user = findUserByIdentifier(db, opts.identifier);
        if (!user) fail("user not found: " + opts.identifier);
        const summary = seedDemo(db, { user, mode: opts.mode, reset: opts.reset, tz: cfg.tz });
        for (const line of formatSummary(summary)) console.log(line);
        log.info("seed_demo", summary);
      }
    } finally {
      db.close();
    }
  } else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (e) {
  console.error("error: " + (e instanceof Error ? e.message : String(e)));
  process.exitCode = 1;
}
