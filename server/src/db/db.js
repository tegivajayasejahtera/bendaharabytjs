// @ts-check
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(here, "migrations");

/**
 * Open (creating if needed) the SQLite database with the SPEC §2 pragmas and apply migrations.
 * @param {string} file database path, or ":memory:"
 * @param {{backupDir?: string, log?: {info: Function}}} [opts]
 * @returns {DatabaseSync}
 */
export function openDb(file, opts = {}) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db, file, opts);
  if (file !== ":memory:") {
    // The database holds password hashes, session hashes and private financial data: keep it owner-only.
    for (const f of [file, file + "-wal", file + "-shm"]) { try { fs.chmodSync(f, 0o600); } catch { /* best effort */ } }
  }
  return db;
}

/** @param {DatabaseSync} db */
export function schemaVersion(db) {
  try {
    const r = /** @type {any} */ (db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get());
    return r ? Number(r.value) : 0;
  } catch {
    return 0;
  }
}

/**
 * Apply migrations/NNN_name.sql files newer than schema_meta.schema_version, each inside a transaction.
 * A VACUUM INTO backup is made before any migration > 001 on an existing database (SPEC §4.3).
 * @param {DatabaseSync} db
 * @param {string} file
 * @param {{backupDir?: string, log?: {info: Function}}} opts
 */
export function migrate(db, file, opts = {}) {
  const current = schemaVersion(db);
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  for (const f of files) {
    const n = Number(f.slice(0, 3));
    if (n <= current) continue;
    if (n > 1 && current > 0 && file !== ":memory:" && opts.backupDir) {
      fs.mkdirSync(opts.backupDir, { recursive: true });
      const dest = path.join(opts.backupDir, "pre-migrate-" + new Date().toISOString().replace(/[:.]/g, "-") + ".db");
      db.exec("VACUUM INTO '" + dest.replace(/'/g, "''") + "'");
      try { fs.chmodSync(dest, 0o600); } catch { /* best effort */ }
    }
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(n));
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    opts.log?.info("migrated", { to: n });
  }
}

let spCounter = 0;

/**
 * Run `fn` atomically. Outside a transaction this is BEGIN IMMEDIATE … COMMIT; inside one it is a
 * SAVEPOINT. `fn` must be synchronous (no awaits while the write lock is held).
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} fn
 * @returns {T}
 */
export function withTx(db, fn) {
  if (db.isTransaction) {
    const sp = "sp" + ++spCounter;
    db.exec("SAVEPOINT " + sp);
    try {
      const r = fn();
      db.exec("RELEASE " + sp);
      return r;
    } catch (e) {
      db.exec("ROLLBACK TO " + sp);
      db.exec("RELEASE " + sp);
      throw e;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch { /* already rolled back */ }
    throw e;
  }
}

/** Consistent snapshot of the live database via VACUUM INTO (works under WAL). Destination must not exist. */
export function snapshotTo(db, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) fs.rmSync(dest);
  db.exec("VACUUM INTO '" + dest.replace(/'/g, "''") + "'");
  try { fs.chmodSync(dest, 0o600); } catch { /* best effort */ }
}
