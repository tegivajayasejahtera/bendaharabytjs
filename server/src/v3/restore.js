// @ts-check
// Safe database restore helper for the maintenance CLI.
// The server must be stopped while restoring: this module swaps the SQLite file atomically and
// moves the previous database (plus its -wal/-shm sidecars) to a timestamped .bak file.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Validate a candidate backup with PRAGMA integrity_check, opened read-only.
 * Throws without modifying the file when it is missing, empty, or not a healthy SQLite database.
 * @param {string} file
 */
export function assertBackupIntegrity(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = /** @type {any[]} */ (db.prepare("PRAGMA integrity_check").all());
    if (rows.length !== 1 || rows[0].integrity_check !== "ok") {
      const details = rows.map((r) => r.integrity_check).join("; ").slice(0, 500);
      throw new Error("integrity_check failed: " + details);
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("integrity_check failed")) throw e;
    throw new Error("integrity_check failed: " + (e instanceof Error ? e.message : String(e)));
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

/**
 * Move a file, falling back to copy + delete across filesystems.
 * @param {string} from
 * @param {string} to
 */
function moveAside(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if (/** @type {any} */ (e)?.code !== "EXDEV") throw e;
    fs.copyFileSync(from, to);
    fs.rmSync(from, { force: true });
  }
}

/**
 * Restore `source` into `dbPath` safely:
 * 1. validate the source with a read-only PRAGMA integrity_check;
 * 2. produce a consistent copy with VACUUM INTO a temp file in the target directory;
 * 3. validate the copy;
 * 4. move the current database (and its -wal/-shm sidecars) to a timestamped .bak;
 * 5. atomically rename the temp copy into place.
 * Works when the current database does not exist yet. On any failure before step 4 the current
 * database and its directory are untouched.
 * @param {{source: string, dbPath: string, backupDir?: string}} opts
 * @returns {{restored: true, source: string, target: string, previous_backup: string | null, bytes: number}}
 */
export function restoreDatabase({ source, dbPath, backupDir }) {
  const src = path.resolve(source);
  const target = path.resolve(dbPath);
  let st;
  try { st = fs.statSync(src); } catch { throw new Error("backup file not found: " + src); }
  if (!st.isFile()) throw new Error("backup path is not a file: " + src);
  if (st.size === 0) throw new Error("backup file is empty: " + src);
  assertBackupIntegrity(src);

  const targetDir = path.dirname(target);
  fs.mkdirSync(targetDir, { recursive: true });
  const tmp = path.join(targetDir, ".restore-" + process.pid + "-" + Date.now() + "-" + Math.random().toString(16).slice(2, 8) + ".tmp.db");
  /** @type {string | null} */
  let previousBackup = null;
  try {
    const srcDb = new DatabaseSync(src, { readOnly: true });
    try {
      srcDb.exec("VACUUM INTO '" + tmp.replace(/'/g, "''") + "'");
    } finally {
      srcDb.close();
    }
    try { fs.chmodSync(tmp, 0o600); } catch { /* best effort */ }
    try { assertBackupIntegrity(tmp); } catch (e) {
      throw new Error("restored copy failed integrity_check: " + (e instanceof Error ? e.message : String(e)));
    }
    if (fs.existsSync(target)) {
      const dir = backupDir ? path.resolve(backupDir) : targetDir;
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      let bak = path.join(dir, "bendahara-before-restore-" + stamp + ".db.bak");
      for (let n = 2; fs.existsSync(bak); n++) bak = path.join(dir, "bendahara-before-restore-" + stamp + "-" + n + ".db.bak");
      moveAside(target, bak);
      for (const suffix of ["-wal", "-shm"]) {
        if (fs.existsSync(target + suffix)) moveAside(target + suffix, bak + suffix);
      }
      previousBackup = bak;
    } else {
      for (const suffix of ["-wal", "-shm"]) fs.rmSync(target + suffix, { force: true });
    }
    try {
      fs.renameSync(tmp, target);
    } catch (e) {
      if (previousBackup) {
        try {
          fs.renameSync(previousBackup, target);
          for (const suffix of ["-wal", "-shm"]) {
            if (fs.existsSync(previousBackup + suffix)) fs.renameSync(previousBackup + suffix, target + suffix);
          }
        } catch { /* keep the original rename error */ }
      }
      throw e;
    }
    return { restored: true, source: src, target, previous_backup: previousBackup, bytes: fs.statSync(target).size };
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}
