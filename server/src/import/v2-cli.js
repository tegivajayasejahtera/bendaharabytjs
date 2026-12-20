#!/usr/bin/env node
// CLI: impor seluruh data Bendahara v2 ke ruang BARU di basis data Bendahara v3.
import fs from "node:fs";
import path from "node:path";
import { loadConfig, REPO_ROOT } from "../config.js";
import { importV2Database } from "./v2.js";

const USAGE = [
  "Pemakaian:",
  "  node src/import/v2-cli.js <path-ke-v2.db> <email-atau-username-pemilik> [opsi]",
  "",
  "Opsi:",
  "  --mode couple|personal|business  Mode ruang baru (default: couple)",
  "  --name \"Nama Ruang\"              Nama ruang baru (default: nama ledger v2)",
  "  --dry-run                        Uji coba: validasi dan ringkasan saja, tidak menulis apa pun",
  "  -h, --help                       Tampilkan bantuan ini",
  "",
  "Konfigurasi v3 dibaca dari .env repo dan variabel lingkungan (DATA_DIR, DB_PATH).",
  "Setiap eksekusi membuat ruang baru; menjalankan ulang akan menggandakan data dengan sengaja.",
].join("\n");

/** Minimal .env parser (KEY=VALUE, komentar #); process.env tetap menang. */
function readDotEnv(file) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 1) continue;
    const key = t.slice(0, eq).trim();
    let val = t.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {{source?: string, owner?: string, mode: string, name?: string, dryRun: boolean, help: boolean}} */
  const out = { mode: "couple", dryRun: false, help: false };
  /** @type {string[]} */
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") { out.help = true; continue; }
    if (a === "--dry-run") { out.dryRun = true; continue; }
    if (a === "--mode") { out.mode = String(argv[++i] ?? ""); continue; }
    if (a.startsWith("--mode=")) { out.mode = a.slice("--mode=".length); continue; }
    if (a === "--name") { out.name = String(argv[++i] ?? ""); continue; }
    if (a.startsWith("--name=")) { out.name = a.slice("--name=".length); continue; }
    if (a.startsWith("-")) throw new Error("Opsi tidak dikenal: " + a);
    positional.push(a);
  }
  out.source = positional[0];
  out.owner = positional[1];
  if (!out.help && positional.length < 2) throw new Error("Argumen <path-ke-v2.db> dan <email-atau-username-pemilik> wajib diisi.");
  return out;
}

/** @param {any} s */
function printSummary(s) {
  console.log(s.dryRun ? "IMPOR V2 — UJI COBA (--dry-run): tidak ada data yang ditulis." : "IMPOR V2 SELESAI.");
  if (s.dryRun) console.log("Ruang baru yang akan dibuat: " + s.spaceName + " [" + s.mode + "]");
  else console.log("Ruang baru: " + s.spaceId + " — " + s.spaceName + " [" + s.mode + "]");
  console.log("Pemilik : " + s.owner.email + " (user " + s.owner.userId + ", anggota " + s.owner.memberId + ")");
  console.log("Sumber  : " + s.source.ledgerId + " — " + s.source.name + " [" + s.source.mode + "]");
  console.log("Diimpor :");
  for (const [k, v] of Object.entries(s.imported)) console.log("  - " + k + ": " + v);
  const skipped = (s.skipped || []).filter((/** @type {any} */ x) => x.count > 0 || ["activities", "change_log", "applied_ops", "drafts"].includes(x.table));
  console.log("Dilewati / tidak diimpor:");
  if (!skipped.length) console.log("  (tidak ada)");
  for (const x of skipped) console.log("  - " + x.table + ": " + x.count + " — " + x.reason);
  if (s.warnings && s.warnings.length) {
    console.log("Peringatan:");
    for (const w of s.warnings) console.log("  - " + w);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return; }
  const fileEnv = readDotEnv(path.join(REPO_ROOT, ".env"));
  const cfg = loadConfig({ ...fileEnv, ...process.env });
  const summary = await importV2Database({
    sourcePath: /** @type {string} */ (args.source),
    targetDbPath: cfg.dbPath,
    ownerEmail: /** @type {string} */ (args.owner),
    mode: /** @type {any} */ (args.mode),
    name: args.name,
    dryRun: args.dryRun,
    log: { info: () => {}, warn: () => {} },
  });
  printSummary(summary);
}

main().catch((e) => {
  console.error("Gagal impor:", e && e.message ? e.message : String(e));
  if (e && e.code === "invalid_mode") console.error(USAGE);
  process.exitCode = 1;
});
