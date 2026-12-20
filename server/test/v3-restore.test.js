// Tests for the safe database restore helper and CLI restore command.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/db/db.js";
import { restoreDatabase } from "../src/v3/restore.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..");
const CLI = path.join(REPO_ROOT, "server", "src", "cli.js");

function tmpDir(prefix = "bd3-restore-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function makeDb(file, marker) {
  const db = openDb(file);
  try {
    db.exec("CREATE TABLE IF NOT EXISTS marker (v TEXT NOT NULL)");
    db.prepare("INSERT INTO marker (v) VALUES (?)").run(marker);
  } finally {
    db.close();
  }
}
function markerOf(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT v FROM marker").get().v;
  } finally {
    db.close();
  }
}

test("valid backup restores over the current DB and keeps a timestamped .bak", () => {
  const dir = tmpDir();
  try {
    const source = path.join(dir, "source.db");
    makeDb(source, "backup-data");
    const sourceSha = sha256(source);
    const backups = path.join(dir, "backups");
    const target = path.join(dir, "data", "bendahara.db");
    makeDb(target, "current-data");

    const out = restoreDatabase({ source, dbPath: target, backupDir: backups });
    assert.equal(out.restored, true);
    assert.equal(out.source, path.resolve(source));
    assert.equal(out.target, path.resolve(target));
    assert.ok(out.previous_backup, "previous DB should be preserved");
    assert.ok(out.previous_backup.endsWith(".bak"));
    assert.equal(path.dirname(out.previous_backup), path.resolve(backups));
    assert.equal(fs.existsSync(out.previous_backup), true);
    assert.equal(markerOf(target), "backup-data");
    assert.equal(markerOf(out.previous_backup), "current-data");
    // The backup source is read-only: it must not be modified by the restore.
    assert.equal(sha256(source), sourceSha);
    // No stale sidecars or temp files remain beside the restored DB.
    const files = fs.readdirSync(path.dirname(target));
    assert.deepEqual(files, ["bendahara.db"]);
    assert.equal(fs.existsSync(target + "-wal"), false);
    assert.equal(fs.existsSync(target + "-shm"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("restore clears stale -wal/-shm and works when the current DB is missing", () => {
  const dir = tmpDir();
  try {
    const source = path.join(dir, "source.db");
    makeDb(source, "backup-two");

    // Existing target with stale sidecars: sidecars move aside with the backup, never onto the restore.
    const target = path.join(dir, "data", "bendahara.db");
    makeDb(target, "old-target");
    const oldBytes = fs.readFileSync(target);
    const oldWal = Buffer.from("stale-wal-bytes");
    const oldShm = Buffer.from("stale-shm-bytes");
    fs.writeFileSync(target + "-wal", oldWal);
    fs.writeFileSync(target + "-shm", oldShm);
    const backups = path.join(dir, "backups");
    const out = restoreDatabase({ source, dbPath: target, backupDir: backups });
    assert.ok(out.previous_backup);
    assert.equal(markerOf(target), "backup-two");
    assert.equal(fs.existsSync(target + "-wal"), false);
    assert.equal(fs.existsSync(target + "-shm"), false);
    assert.deepEqual(fs.readFileSync(out.previous_backup), oldBytes);
    assert.deepEqual(fs.readFileSync(out.previous_backup + "-wal"), oldWal);
    assert.deepEqual(fs.readFileSync(out.previous_backup + "-shm"), oldShm);

    // Missing target DB and missing target directory: restore creates them with no backup file.
    const fresh = path.join(dir, "fresh", "deep", "bendahara.db");
    const out2 = restoreDatabase({ source, dbPath: fresh, backupDir: backups });
    assert.equal(out2.previous_backup, null);
    assert.equal(markerOf(fresh), "backup-two");
    assert.equal(fs.existsSync(fresh + "-wal"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("invalid backup files fail without touching the current DB", () => {
  const dir = tmpDir();
  try {
    const targetDir = path.join(dir, "data");
    const target = path.join(targetDir, "bendahara.db");
    makeDb(target, "keep-me");
    const beforeSha = sha256(target);
    const backups = path.join(dir, "backups");

    const garbage = path.join(dir, "garbage.db");
    fs.writeFileSync(garbage, "this is definitely not a sqlite database\n".repeat(20));
    assert.throws(() => restoreDatabase({ source: garbage, dbPath: target, backupDir: backups }), /integrity_check/);
    assert.equal(sha256(target), beforeSha);
    assert.equal(fs.existsSync(backups), false);
    assert.deepEqual(fs.readdirSync(targetDir), ["bendahara.db"]);

    const empty = path.join(dir, "empty.db");
    fs.writeFileSync(empty, "");
    assert.throws(() => restoreDatabase({ source: empty, dbPath: target, backupDir: backups }), /empty/);
    assert.equal(sha256(target), beforeSha);

    const missing = path.join(dir, "nope.db");
    assert.throws(() => restoreDatabase({ source: missing, dbPath: target, backupDir: backups }), /not found/);
    assert.equal(sha256(target), beforeSha);

    // Corrupted SQLite content is rejected by integrity_check as well.
    const corrupt = path.join(dir, "corrupt.db");
    makeDb(corrupt, "broken");
    const buf = fs.readFileSync(corrupt);
    for (let i = 100; i < Math.min(buf.length, 1200); i += 1) buf[i] = 0xff;
    fs.writeFileSync(corrupt, buf);
    assert.throws(() => restoreDatabase({ source: corrupt, dbPath: target, backupDir: backups }), /integrity_check/);
    assert.equal(sha256(target), beforeSha);
    assert.equal(fs.existsSync(backups), false);
    assert.deepEqual(fs.readdirSync(targetDir), ["bendahara.db"]);
    assert.equal(markerOf(target), "keep-me");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI restore warns to stop the server, restores, and rejects invalid backups", () => {
  const dir = tmpDir();
  try {
    const source = path.join(dir, "source.db");
    makeDb(source, "cli-backup");
    const dataDir = path.join(dir, "data");
    const target = path.join(dataDir, "bendahara.db");
    makeDb(target, "cli-current");
    const backups = path.join(dir, "backups");
    const env = { ...process.env, DATA_DIR: dataDir, DB_PATH: target, BACKUP_DIR: backups, LOG_LEVEL: "info", RATES_ENABLED: "0" };
    const run = (args) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, ...args], { cwd: REPO_ROOT, env, encoding: "utf8", timeout: 20000 });

    const r = run(["restore", source]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /hentikan server/i);
    assert.match(r.stdout, /"msg":"restore_ok"/);
    assert.equal(markerOf(target), "cli-backup");
    const baks = fs.readdirSync(backups).filter((f) => f.endsWith(".bak"));
    assert.equal(baks.length, 1);
    assert.equal(markerOf(path.join(backups, baks[0])), "cli-current");

    const garbage = path.join(dir, "bad.db");
    fs.writeFileSync(garbage, "not sqlite");
    const targetSha = sha256(target);
    const bad = run(["restore", garbage]);
    assert.notEqual(bad.status, 0);
    assert.ok(bad.stderr.length > 0);
    assert.equal(sha256(target), targetSha);
    assert.equal(markerOf(target), "cli-backup");
    assert.equal(fs.readdirSync(backups).filter((f) => f.endsWith(".bak")).length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
