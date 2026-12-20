// Bendahara v2 -> v3 importer tests (synthetic v2 database only; never touches real v2 data).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { createLogger } from "../src/log.js";
import { openDb } from "../src/db/db.js";
import { importV2Database, ImportError } from "../src/import/v2.js";

const execFileP = promisify(execFile);
const CLI_PATH = fileURLToPath(new URL("../src/import/v2-cli.js", import.meta.url));

// ---------- Synthetic v2 schema (v2 migrations 001-004, written out as a fixture) ----------
const V2_SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE ledgers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'household' CHECK (mode IN ('household','single','organisation')),
  base_currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(base_currency) = 3),
  setup_completed_at TEXT, purged_seq INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  created_at TEXT NOT NULL, last_seen_at TEXT
);
CREATE TABLE members (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), user_id TEXT NOT NULL,
  display_name TEXT NOT NULL, colour TEXT NOT NULL DEFAULT 'cat-3',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','viewer')),
  sort INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX ux_members_ledger_user ON members(ledger_id, user_id);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','bank','ewallet','credit_card','loan_payable','loan_receivable')),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(currency) = 3),
  opening_balance INTEGER NOT NULL DEFAULT 0, opening_date TEXT NOT NULL, owner_member_id TEXT,
  icon TEXT NOT NULL DEFAULT 'wallet', colour TEXT NOT NULL DEFAULT 'cat-0',
  include_in_total INTEGER NOT NULL DEFAULT 1 CHECK (include_in_total IN (0,1)),
  credit_limit INTEGER, statement_day INTEGER CHECK (statement_day BETWEEN 1 AND 31),
  due_day INTEGER CHECK (due_day BETWEEN 1 AND 31),
  min_payment_pct REAL NOT NULL DEFAULT 10 CHECK (min_payment_pct BETWEEN 0 AND 100),
  min_payment_floor INTEGER NOT NULL DEFAULT 50000, note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  limit_group TEXT,
  CHECK (kind <> 'credit_card' OR (credit_limit > 0 AND statement_day IS NOT NULL AND due_day IS NOT NULL))
);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), parent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')), name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'circle-ellipsis', colour TEXT NOT NULL DEFAULT 'cat-0',
  system_key TEXT CHECK (system_key IN ('fee','other_expense','other_income')),
  sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX ux_categories_system ON categories(ledger_id, system_key) WHERE system_key IS NOT NULL AND deleted_at IS NULL;
CREATE TABLE tags (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), name TEXT NOT NULL,
  colour TEXT NOT NULL DEFAULT 'cat-0', version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX ux_tags_name ON tags(ledger_id, name COLLATE NOCASE) WHERE deleted_at IS NULL;
CREATE TABLE transactions (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer','adjustment')),
  date TEXT NOT NULL, account_id TEXT NOT NULL, to_account_id TEXT, category_id TEXT,
  amount INTEGER NOT NULL, currency TEXT NOT NULL, rate_to_base REAL NOT NULL DEFAULT 1 CHECK (rate_to_base > 0),
  base_amount INTEGER NOT NULL, to_amount INTEGER, orig_amount INTEGER, orig_currency TEXT,
  member_id TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', tag_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tag_ids)),
  parent_id TEXT, recurring_id TEXT, occurrence_date TEXT, loan_id TEXT, instalment_no INTEGER, goal_id TEXT,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((kind IN ('expense','income') AND category_id IS NOT NULL AND to_account_id IS NULL AND amount > 0)
      OR (kind = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id AND category_id IS NULL AND amount > 0 AND to_amount > 0)
      OR (kind = 'adjustment' AND category_id IS NULL AND to_account_id IS NULL AND amount <> 0)),
  CHECK ((orig_amount IS NULL) = (orig_currency IS NULL)),
  CHECK ((recurring_id IS NULL) = (occurrence_date IS NULL)),
  CHECK ((loan_id IS NULL) = (instalment_no IS NULL))
);
CREATE TABLE receipts (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), tx_id TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 307200), width INTEGER NOT NULL, height INTEGER NOT NULL,
  sha256 TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE TABLE budgets (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), category_id TEXT NOT NULL,
  month TEXT NOT NULL CHECK (month = '*' OR month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount INTEGER NOT NULL CHECK (amount >= 0), carry_over INTEGER NOT NULL DEFAULT 0 CHECK (carry_over IN (0,1)),
  start_month TEXT, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((month = '*') = (start_month IS NOT NULL))
);
CREATE TABLE recurring (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer')), amount INTEGER NOT NULL CHECK (amount > 0),
  account_id TEXT NOT NULL, to_account_id TEXT, category_id TEXT, member_id TEXT, note TEXT NOT NULL DEFAULT '',
  freq TEXT NOT NULL CHECK (freq IN ('daily','weekly','monthly','yearly')),
  interval INTEGER NOT NULL DEFAULT 1 CHECK (interval BETWEEN 1 AND 24),
  day_of_month INTEGER CHECK (day_of_month BETWEEN 1 AND 31),
  weekday INTEGER CHECK (weekday BETWEEN 1 AND 7), month_of_year INTEGER CHECK (month_of_year BETWEEN 1 AND 12),
  start_date TEXT NOT NULL, end_date TEXT, remind_days INTEGER NOT NULL DEFAULT 3 CHECK (remind_days BETWEEN 0 AND 30),
  skipped_dates TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(skipped_dates)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((kind = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK ((kind = 'transfer') = (category_id IS NULL))
);
CREATE TABLE goals (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), name TEXT NOT NULL,
  target_amount INTEGER NOT NULL CHECK (target_amount > 0), target_date TEXT, account_id TEXT,
  initial_amount INTEGER NOT NULL DEFAULT 0, icon TEXT NOT NULL DEFAULT 'target', colour TEXT NOT NULL DEFAULT 'cat-2',
  achieved_at TEXT, sort INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE TABLE loans (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), account_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('payable','receivable')), counterparty TEXT NOT NULL,
  principal INTEGER NOT NULL CHECK (principal > 0), annual_rate REAL NOT NULL DEFAULT 0 CHECK (annual_rate >= 0 AND annual_rate <= 100),
  method TEXT NOT NULL DEFAULT 'none' CHECK (method IN ('annuity','flat','none')),
  term_months INTEGER CHECK (term_months BETWEEN 1 AND 600), instalment INTEGER CHECK (instalment > 0),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31), start_date TEXT NOT NULL,
  first_instalment_no INTEGER NOT NULL DEFAULT 1, pay_account_id TEXT, note TEXT NOT NULL DEFAULT '',
  closed_at TEXT, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK (term_months IS NOT NULL OR instalment IS NOT NULL)
);
CREATE UNIQUE INDEX ux_loans_account ON loans(ledger_id, account_id) WHERE deleted_at IS NULL;
CREATE TABLE card_statements (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), account_id TEXT NOT NULL,
  period_end TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0), min_payment INTEGER CHECK (min_payment >= 0),
  due_date TEXT NOT NULL, version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE TABLE settings (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), member_id TEXT,
  key TEXT NOT NULL, value TEXT NOT NULL CHECK (json_valid(value)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE TABLE currency_rates (
  ledger_id TEXT NOT NULL, date TEXT NOT NULL, code TEXT NOT NULL CHECK (length(code) = 3),
  rate REAL NOT NULL CHECK (rate > 0), source TEXT NOT NULL CHECK (source IN ('auto','manual')),
  fetched_at TEXT NOT NULL, updated_by TEXT,
  PRIMARY KEY (ledger_id, date, code)
);
CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, ledger_id TEXT NOT NULL, entity TEXT NOT NULL, row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')), member_id TEXT, at TEXT NOT NULL
);
CREATE TABLE applied_ops (
  op_id TEXT NOT NULL, ledger_id TEXT NOT NULL, member_id TEXT NOT NULL, entity TEXT NOT NULL, row_id TEXT NOT NULL,
  status TEXT NOT NULL, result TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (ledger_id, op_id)
);
CREATE TABLE activities (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  kind TEXT NOT NULL CHECK (kind IN ('transactions','accounts','categories','tags','receipts','budgets','recurring','goals','loans','card_statements','settings','members','ledgers','mixed','conflict')),
  action TEXT NOT NULL CHECK (action IN ('created','updated','deleted','mixed')),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 500), detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
-- v2 had no drafts in migrations; an extra table exercises the skip reporter.
CREATE TABLE drafts (id TEXT PRIMARY KEY, body TEXT);
CREATE TABLE legacy_notes (id TEXT PRIMARY KEY, note TEXT);
INSERT INTO schema_meta (key, value) VALUES ('schema_version', '4');
`;

const IDS = {
  L: "10000000-0000-4000-8000-000000000001",
  U1: "10000000-0000-4000-8000-000000000101",
  U2: "10000000-0000-4000-8000-000000000102",
  M1: "10000000-0000-4000-8000-000000000201",
  M2: "10000000-0000-4000-8000-000000000202",
  A_CASH: "10000000-0000-4000-8000-000000000301",
  A_BANK: "10000000-0000-4000-8000-000000000302",
  A_CARD: "10000000-0000-4000-8000-000000000303",
  C_EXP: "10000000-0000-4000-8000-000000000401",
  C_EXP_CHILD: "10000000-0000-4000-8000-000000000402",
  C_FEE: "10000000-0000-4000-8000-000000000403",
  C_INC: "10000000-0000-4000-8000-000000000404",
  C_OTHER_EXP: "10000000-0000-4000-8000-000000000405",
  C_OTHER_INC: "10000000-0000-4000-8000-000000000406",
  C_DEL: "10000000-0000-4000-8000-000000000407",
  T1: "10000000-0000-4000-8000-000000000501",
  T2: "10000000-0000-4000-8000-000000000502",
  B1: "10000000-0000-4000-8000-000000000601",
  B2: "10000000-0000-4000-8000-000000000602",
  G1: "10000000-0000-4000-8000-000000000701",
  LN1: "10000000-0000-4000-8000-000000000801",
  R1: "10000000-0000-4000-8000-000000000901",
  CS1: "10000000-0000-4000-8000-000000000a01",
  TX1: "10000000-0000-4000-8000-000000000b01",
  TX2: "10000000-0000-4000-8000-000000000b02",
  TX3: "10000000-0000-4000-8000-000000000b03",
  TX4: "10000000-0000-4000-8000-000000000b04",
  TX5: "10000000-0000-4000-8000-000000000b05",
  TX6: "10000000-0000-4000-8000-000000000b06",
  TX7: "10000000-0000-4000-8000-000000000b07",
  TX8: "10000000-0000-4000-8000-000000000b08",
  TX9: "10000000-0000-4000-8000-000000000b09",
  RCP1: "10000000-0000-4000-8000-000000000c01",
  RCP2: "10000000-0000-4000-8000-000000000c02",
  MISSING_TX: "10000000-0000-4000-8000-000000000999",
};
const NOW = "2026-01-10T00:00:00.000Z";

function ins(db, table, obj) {
  const keys = Object.keys(obj);
  db.prepare("INSERT INTO " + table + " (" + keys.join(", ") + ") VALUES (" + keys.map(() => "?").join(", ") + ")")
    .run(...keys.map((k) => (obj[k] === undefined ? null : obj[k])));
}

/** Build a synthetic v2 database fixture in the temp dir. */
function createV2Fixture(file) {
  const db = new DatabaseSync(file);
  db.exec(V2_SCHEMA);
  const base = { version: 1, created_at: NOW, created_by: null, updated_at: NOW, updated_by: null, deleted_at: null };

  ins(db, "ledgers", { id: IDS.L, name: "Rumah Tangga Uji", mode: "household", base_currency: "IDR", setup_completed_at: null, purged_seq: 0, ...base });
  ins(db, "users", { id: IDS.U1, username: "owner", display_name: "Ani", created_at: NOW, last_seen_at: NOW });
  ins(db, "users", { id: IDS.U2, username: "partner", display_name: "Budi", created_at: NOW, last_seen_at: NOW });
  ins(db, "members", { id: IDS.M1, ledger_id: IDS.L, user_id: IDS.U1, display_name: "Ani", colour: "cat-3", role: "owner", sort: 0, ...base });
  ins(db, "members", { id: IDS.M2, ledger_id: IDS.L, user_id: IDS.U2, display_name: "Budi", colour: "cat-8", role: "member", sort: 1, ...base });

  ins(db, "accounts", {
    id: IDS.A_CASH, ledger_id: IDS.L, name: "Tunai", kind: "cash", currency: "IDR", opening_balance: 500000,
    opening_date: "2026-01-01", owner_member_id: IDS.M1, icon: "wallet", colour: "cat-0", include_in_total: 1,
    credit_limit: null, limit_group: null, statement_day: null, due_day: null, min_payment_pct: 10, min_payment_floor: 50000,
    note: "", sort: 0, archived: 0, ...base,
  });
  ins(db, "accounts", {
    id: IDS.A_BANK, ledger_id: IDS.L, name: "Bank BCA", kind: "bank", currency: "IDR", opening_balance: 1000000,
    opening_date: "2026-01-01", owner_member_id: IDS.M2, icon: "landmark", colour: "cat-2", include_in_total: 1,
    credit_limit: null, limit_group: null, statement_day: null, due_day: null, min_payment_pct: 10, min_payment_floor: 50000,
    note: "rekening gaji", sort: 1, archived: 0, ...base,
  });
  ins(db, "accounts", {
    id: IDS.A_CARD, ledger_id: IDS.L, name: "Kartu Kredit Uji", kind: "credit_card", currency: "IDR", opening_balance: 0,
    opening_date: "2026-01-01", owner_member_id: IDS.M1, icon: "credit-card", colour: "cat-4", include_in_total: 1,
    credit_limit: 5000000, limit_group: "BCA", statement_day: 25, due_day: 5, min_payment_pct: 10, min_payment_floor: 50000,
    note: "", sort: 2, archived: 0, ...base,
  });

  const cat = (id, name, kind, extra = {}) => ins(db, "categories", {
    id, ledger_id: IDS.L, parent_id: null, kind, name, icon: "circle-ellipsis", colour: "cat-0", system_key: null,
    sort: 0, archived: 0, ...base, ...extra,
  });
  cat(IDS.C_EXP, "Makan & Minum", "expense", { icon: "utensils", colour: "cat-1", sort: 0 });
  cat(IDS.C_EXP_CHILD, "Makan di luar", "expense", { parent_id: IDS.C_EXP, icon: "utensils", colour: "cat-1", sort: 0 });
  cat(IDS.C_FEE, "Biaya Admin", "expense", { icon: "percent", colour: "cat-0", system_key: "fee", sort: 12 });
  cat(IDS.C_INC, "Gaji", "income", { icon: "briefcase", colour: "cat-2", sort: 14 });
  cat(IDS.C_OTHER_EXP, "Lain-lain", "expense", { icon: "circle-ellipsis", colour: "cat-0", system_key: "other_expense", sort: 13 });
  cat(IDS.C_OTHER_INC, "Pemasukan Lain", "income", { icon: "circle-plus", colour: "cat-0", system_key: "other_income", sort: 15 });
  cat(IDS.C_DEL, "Kategori Hapus", "expense", { sort: 99, deleted_at: "2026-01-02T00:00:00.000Z" });

  ins(db, "tags", { id: IDS.T1, ledger_id: IDS.L, name: "Liburan", colour: "cat-4", ...base });
  ins(db, "tags", { id: IDS.T2, ledger_id: IDS.L, name: "Kantor", colour: "cat-5", ...base });

  ins(db, "budgets", { id: IDS.B1, ledger_id: IDS.L, category_id: IDS.C_EXP, month: "*", amount: 2000000, carry_over: 0, start_month: "2026-01", ...base });
  ins(db, "budgets", { id: IDS.B2, ledger_id: IDS.L, category_id: IDS.C_EXP_CHILD, month: "2026-01", amount: 500000, carry_over: 1, start_month: null, ...base });
  ins(db, "goals", { id: IDS.G1, ledger_id: IDS.L, name: "Dana Darurat", target_amount: 10000000, target_date: "2026-12-31", account_id: IDS.A_BANK, initial_amount: 1000000, icon: "target", colour: "cat-2", achieved_at: null, sort: 0, archived: 0, ...base });
  ins(db, "loans", { id: IDS.LN1, ledger_id: IDS.L, account_id: IDS.A_BANK, direction: "payable", counterparty: "Bank Uji", principal: 5000000, annual_rate: 12, method: "annuity", term_months: 12, instalment: 450000, due_day: 5, start_date: "2026-01-01", first_instalment_no: 1, pay_account_id: IDS.A_CASH, note: "cicilan", closed_at: null, ...base });
  ins(db, "recurring", { id: IDS.R1, ledger_id: IDS.L, name: "Internet", kind: "expense", amount: 300000, account_id: IDS.A_CASH, to_account_id: null, category_id: IDS.C_EXP_CHILD, member_id: IDS.M1, note: "bulanan", freq: "monthly", interval: 1, day_of_month: 10, weekday: null, month_of_year: null, start_date: "2026-01-10", end_date: null, remind_days: 3, skipped_dates: JSON.stringify(["2026-03-10"]), active: 1, ...base });
  ins(db, "card_statements", { id: IDS.CS1, ledger_id: IDS.L, account_id: IDS.A_CARD, period_end: "2026-01-25", amount: 750000, min_payment: 75000, due_date: "2026-02-05", ...base });

  const setting = (id, key, value, member_id = null) => ins(db, "settings", { id, ledger_id: IDS.L, member_id, key, value: JSON.stringify(value), ...base });
  setting("L:base_currency", "base_currency", "IDR");
  setting("L:timezone", "timezone", "Asia/Makassar");
  setting("L:currencies", "currencies", ["IDR", "USD"]);
  setting("L:setup_by", "setup_by", IDS.M1);
  setting("L:api_secret", "api_secret", "RAHASIA-V2");
  setting("L:auth_token", "auth_token", "TOKEN-V2");
  setting("M:" + IDS.M1 + ":last_account_id", "last_account_id", IDS.A_CASH, IDS.M1);

  ins(db, "currency_rates", { ledger_id: "*", date: "2026-01-05", code: "USD", rate: 16000, source: "auto", fetched_at: NOW, updated_by: null });
  ins(db, "currency_rates", { ledger_id: IDS.L, date: "2026-01-05", code: "USD", rate: 15500, source: "manual", fetched_at: NOW, updated_by: IDS.M1 });
  ins(db, "currency_rates", { ledger_id: IDS.L, date: "2026-01-05", code: "EUR", rate: 17000, source: "auto", fetched_at: NOW, updated_by: null });
  ins(db, "currency_rates", { ledger_id: "20000000-0000-4000-8000-000000000001", date: "2026-01-05", code: "GBP", rate: 20000, source: "manual", fetched_at: NOW, updated_by: null });

  const tx = (id, extra) => ins(db, "transactions", {
    id, ledger_id: IDS.L, kind: "expense", date: "2026-01-05", account_id: IDS.A_CASH, to_account_id: null,
    category_id: null, amount: 1000, currency: "IDR", rate_to_base: 1, base_amount: 1000, to_amount: null,
    orig_amount: null, orig_currency: null, member_id: IDS.M1, note: "", tag_ids: "[]", parent_id: null,
    recurring_id: null, occurrence_date: null, loan_id: null, instalment_no: null, goal_id: null, ...base, ...extra,
  });
  tx(IDS.TX1, { date: "2026-01-05", account_id: IDS.A_CASH, category_id: IDS.C_EXP_CHILD, amount: 75000, base_amount: 75000, member_id: IDS.M1, note: "Makan siang", tag_ids: JSON.stringify([IDS.T1]), goal_id: IDS.G1 });
  tx(IDS.TX2, { date: "2026-01-06", account_id: IDS.A_CASH, category_id: IDS.C_EXP_CHILD, amount: 300000, base_amount: 300000, member_id: IDS.M1, note: "Internet Jan", recurring_id: IDS.R1, occurrence_date: "2026-01-10" });
  tx(IDS.TX3, { kind: "income", date: "2026-01-07", account_id: IDS.A_BANK, category_id: IDS.C_INC, amount: 5000000, base_amount: 5000000, member_id: IDS.M2, note: "Gaji" });
  tx(IDS.TX4, { kind: "transfer", date: "2026-01-08", account_id: IDS.A_BANK, to_account_id: IDS.A_CASH, category_id: null, amount: 1000000, to_amount: 1000000, base_amount: 1000000, member_id: IDS.M2, note: "Tarik tunai" });
  tx(IDS.TX5, { kind: "adjustment", date: "2026-01-09", account_id: IDS.A_CASH, category_id: null, amount: -5000, base_amount: -5000, member_id: IDS.M1, note: "Koreksi" });
  tx(IDS.TX6, { date: "2026-02-05", account_id: IDS.A_BANK, category_id: IDS.C_EXP, amount: 450000, base_amount: 450000, member_id: IDS.M2, note: "Cicilan 1", loan_id: IDS.LN1, instalment_no: 1 });
  tx(IDS.TX7, { date: "2026-02-07", account_id: IDS.A_CASH, category_id: IDS.C_EXP_CHILD, amount: 100000, base_amount: 100000, member_id: IDS.M1, note: "Dengan nominal asal", orig_amount: 10, orig_currency: "USD", parent_id: IDS.TX1 });
  tx(IDS.TX8, { date: "2026-02-08", account_id: IDS.A_CASH, category_id: IDS.C_DEL, amount: 20000, base_amount: 20000, member_id: IDS.M1, note: "Kategori terhapus" });
  tx(IDS.TX9, { date: "2026-02-09", account_id: IDS.A_CASH, category_id: IDS.C_EXP, amount: 9999, base_amount: 9999, member_id: IDS.M1, note: "Transaksi terhapus", deleted_at: "2026-02-10T00:00:00.000Z" });

  ins(db, "receipts", { id: IDS.RCP1, ledger_id: IDS.L, tx_id: IDS.TX1, mime: "image/jpeg", bytes: 1234, width: 10, height: 20, sha256: "a".repeat(64), ...base });
  ins(db, "receipts", { id: IDS.RCP2, ledger_id: IDS.L, tx_id: IDS.MISSING_TX, mime: "image/png", bytes: 200, width: 5, height: 5, sha256: "b".repeat(64), ...base });

  const act = (id, summary) => ins(db, "activities", { id, ledger_id: IDS.L, kind: "transactions", action: "created", summary, detail: "{}", count: 1, ...base });
  act("act-1", "Catat transaksi");
  act("act-2", "Ubah transaksi");
  for (let i = 1; i <= 3; i++) ins(db, "change_log", { ledger_id: IDS.L, entity: "transactions", row_id: IDS.TX1, op: "upsert", member_id: IDS.M1, at: NOW });
  ins(db, "applied_ops", { op_id: "op-1", ledger_id: IDS.L, member_id: IDS.M1, entity: "transactions", row_id: IDS.TX1, status: "applied", result: "{}", at: NOW });
  ins(db, "drafts", { id: "draft-1", body: "Belum disimpan" });
  ins(db, "legacy_notes", { id: "note-1", note: "a" });
  ins(db, "legacy_notes", { id: "note-2", note: "b" });
  db.close();
  return IDS;
}

// ---------- v3 test server helpers ----------
async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-v2import-"));
  const web = path.join(dir, "web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, "index.html"), "<html>ok</html>");
  const dataDir = path.join(dir, "data");
  const cfg = loadConfig({
    DATA_DIR: dataDir, PORT: "0", BASE_PATH: "", RATES_ENABLED: "0", WEB_BUILD_DIR: web,
    LOG_LEVEL: "error", TZ: "Asia/Makassar",
  });
  const inst = createApp(cfg, { log: createLogger("error", () => {}), jobs: false });
  const port = await inst.listen();
  const base = "http://127.0.0.1:" + port;

  async function raw(method, p, opts = {}) {
    const { cookie, body, ledger, headers = {} } = opts;
    const h = { Accept: "application/json", ...headers };
    if (cookie) h.Cookie = cookie;
    if (ledger) h["X-Ledger-Id"] = ledger;
    let payload;
    if (body !== undefined) { h["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    else if (method === "POST" || method === "PUT" || method === "PATCH") { h["Content-Type"] = "application/json"; payload = "{}"; }
    const r = await fetch(base + p, { method, headers: h, body: payload });
    const text = await r.text();
    let parsed = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* leave text */ }
    return { status: r.status, body: parsed, headers: r.headers };
  }

  let seq = 0;
  async function register(emailPrefix, name) {
    seq++;
    const email = emailPrefix.includes("@") ? emailPrefix : emailPrefix + seq + "@example.com";
    const r = await raw("POST", "/api/auth/register", { body: { email, password: "password123", name } });
    assert.equal(r.status, 201, "register failed: " + JSON.stringify(r.body));
    const setCookies = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : [r.headers.get("set-cookie") || ""];
    const cookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
    const me = await raw("GET", "/api/me", { cookie });
    assert.equal(me.status, 200);
    return { cookie, userId: r.body.user.id, email, name, personal: me.body.active_space_id, today: me.body.today };
  }

  return {
    ...inst, dir, dataDir, cfg, base, raw, register,
    tmp: (name) => path.join(dir, name),
    dbPath: path.join(dataDir, "bendahara.db"),
    counts() {
      const tables = ["ledgers", "members", "accounts", "categories", "tags", "budgets", "goals", "loans", "recurring", "card_statements", "transactions", "receipts", "settings", "currency_rates", "change_log"];
      const out = {};
      for (const t of tables) out[t] = Number(inst.db.prepare("SELECT COUNT(*) AS n FROM " + t).get().n);
      return out;
    },
    async close() { await inst.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** Import the synthetic fixture and assert the summary + DB mapping in detail. */
async function importFixture(s, owner, v2, opts = {}) {
  const summary = await importV2Database({
    sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email,
    mode: "couple", name: "Impor Keluarga", log: { info() {}, warn() {} }, ...opts,
  });
  assert.equal(summary.dryRun, false);
  assert.equal(summary.mode, "couple");
  assert.equal(summary.spaceName, "Impor Keluarga");
  assert.ok(summary.spaceId, "spaceId must be returned");
  assert.deepEqual(summary.imported, {
    ledgers: 1, members: 2, accounts: 3, categories: 6, tags: 2, budgets: 2, transactions: 8, receipts: 1,
    goals: 1, loans: 1, recurring: 1, card_statements: 1, settings: 5, currency_rates: 2,
  });
  return summary;
}

test("impor v2 lengkap: mapping ruang/anggota/transaksi/tag/resep/pengaturan/kurs dan terlihat lewat API", async () => {
  const s = await startServer();
  try {
    const owner = await s.register("owner@example.com", "Ani");
    const spouse = await s.register("partner@example.com", "Budi");
    const v2File = s.tmp("v2.db");
    const ids = createV2Fixture(v2File);
    assert.ok(fs.existsSync(v2File));
    const space = await importFixture(s, owner, v2File, {});

    assert.deepEqual(space.owner, { userId: owner.userId, email: owner.email, memberId: space.owner.memberId });
    assert.equal(space.source.ledgerId, ids.L);
    assert.equal(space.source.name, "Rumah Tangga Uji");
    assert.deepEqual(space.warnings, [], "both members matched real v3 users");

    // Skipped/unsupported items are counted and explained.
    const skip = (table) => space.skipped.find((x) => x.table === table);
    assert.equal(skip("activities").count, 2);
    assert.equal(skip("change_log").count, 3);
    assert.equal(skip("applied_ops").count, 1);
    assert.equal(skip("drafts").count, 1);
    assert.equal(skip("legacy_notes").count, 2);
    assert.equal(skip("receipt_files").count, 1);
    assert.equal(skip("users").count, 2);
    assert.equal(skip("settings").count, 2, "unsafe settings keys skipped");
    assert.equal(skip("transactions").count, 1, "deleted v2 transaction skipped");
    assert.equal(skip("receipts").count, 1, "receipt with missing parent tx skipped");
    assert.equal(space.skipped.find((x) => x.table === "categories").count, 1);

    const db = s.db;
    // Ledger / new space.
    const ledger = db.prepare("SELECT * FROM ledgers WHERE id = ?").get(space.spaceId);
    assert.equal(ledger.name, "Impor Keluarga");
    assert.equal(ledger.mode, "household");
    assert.equal(ledger.owner_user_id, owner.userId);
    assert.equal(ledger.base_currency, "IDR");
    assert.ok(ledger.setup_completed_at);
    assert.equal(ledger.org_pin_hash, null);

    // Members: v2 ids remapped; both users matched by username/display name.
    const members = db.prepare("SELECT * FROM members WHERE ledger_id = ? ORDER BY sort").all(space.spaceId);
    assert.equal(members.length, 2);
    assert.equal(members[0].display_name, "Ani");
    assert.equal(members[0].colour, "cat-3");
    assert.equal(members[0].role, "owner");
    assert.equal(members[0].user_id, owner.userId);
    assert.equal(members[1].display_name, "Budi");
    assert.equal(members[1].colour, "cat-8");
    assert.equal(members[1].role, "member");
    assert.equal(members[1].user_id, spouse.userId);
    assert.equal(space.owner.memberId, members[0].id);
    assert.notEqual(members[0].id, ids.M1);

    // Accounts.
    const accounts = db.prepare("SELECT * FROM accounts WHERE ledger_id = ? ORDER BY sort").all(space.spaceId);
    assert.equal(accounts.length, 3);
    const accByName = new Map(accounts.map((a) => [a.name, a]));
    assert.equal(accByName.get("Tunai").kind, "cash");
    assert.equal(accByName.get("Tunai").opening_balance, 500000);
    assert.equal(accByName.get("Tunai").owner_member_id, members[0].id);
    assert.equal(accByName.get("Bank BCA").owner_member_id, members[1].id);
    assert.equal(accByName.get("Kartu Kredit Uji").credit_limit, 5000000);
    assert.equal(accByName.get("Kartu Kredit Uji").limit_group, "BCA");
    assert.equal(accByName.get("Kartu Kredit Uji").statement_day, 25);
    assert.equal(accByName.get("Kartu Kredit Uji").due_day, 5);
    assert.notEqual(accByName.get("Tunai").id, ids.A_CASH);

    // Categories: parent/child links, system keys, deleted category absent.
    const cats = db.prepare("SELECT * FROM categories WHERE ledger_id = ?").all(space.spaceId);
    assert.equal(cats.length, 6);
    const catByName = new Map(cats.map((c) => [c.name, c]));
    assert.equal(catByName.get("Makan di luar").parent_id, catByName.get("Makan & Minum").id);
    assert.equal(catByName.get("Biaya Admin").system_key, "fee");
    assert.equal(catByName.get("Lain-lain").system_key, "other_expense");
    assert.equal(catByName.get("Pemasukan Lain").system_key, "other_income");
    assert.equal(catByName.get("Gaji").kind, "income");
    assert.ok(!catByName.has("Kategori Hapus"), "deleted v2 category must not be imported");

    // Tags.
    const tags = db.prepare("SELECT * FROM tags WHERE ledger_id = ?").all(space.spaceId);
    assert.equal(tags.length, 2);
    const tagByName = new Map(tags.map((t) => [t.name, t]));
    assert.equal(tagByName.get("Liburan").colour, "cat-4");
    assert.notEqual(tagByName.get("Liburan").id, ids.T1);

    // Budgets.
    const budgets = db.prepare("SELECT * FROM budgets WHERE ledger_id = ? ORDER BY month DESC").all(space.spaceId);
    assert.equal(budgets.length, 2);
    const template = budgets.find((b) => b.month === "*");
    const override = budgets.find((b) => b.month === "2026-01");
    assert.equal(template.amount, 2000000);
    assert.equal(template.start_month, "2026-01");
    assert.equal(template.category_id, catByName.get("Makan & Minum").id);
    assert.equal(override.amount, 500000);
    assert.equal(override.carry_over, 1);
    assert.equal(override.category_id, catByName.get("Makan di luar").id);

    // Goals / loans / recurring / card statements.
    const goal = db.prepare("SELECT * FROM goals WHERE ledger_id = ?").get(space.spaceId);
    assert.equal(goal.name, "Dana Darurat");
    assert.equal(goal.target_amount, 10000000);
    assert.equal(goal.account_id, accByName.get("Bank BCA").id);
    const loan = db.prepare("SELECT * FROM loans WHERE ledger_id = ?").get(space.spaceId);
    assert.equal(loan.counterparty, "Bank Uji");
    assert.equal(loan.direction, "payable");
    assert.equal(loan.method, "annuity");
    assert.equal(loan.term_months, 12);
    assert.equal(loan.instalment, 450000);
    assert.equal(loan.account_id, accByName.get("Bank BCA").id);
    assert.equal(loan.pay_account_id, accByName.get("Tunai").id);
    const recurring = db.prepare("SELECT * FROM recurring WHERE ledger_id = ?").get(space.spaceId);
    assert.equal(recurring.name, "Internet");
    assert.equal(recurring.freq, "monthly");
    assert.equal(recurring.day_of_month, 10);
    assert.deepEqual(JSON.parse(recurring.skipped_dates), ["2026-03-10"]);
    assert.equal(recurring.account_id, accByName.get("Tunai").id);
    assert.equal(recurring.category_id, catByName.get("Makan di luar").id);
    assert.equal(recurring.member_id, members[0].id);
    const stmt = db.prepare("SELECT * FROM card_statements WHERE ledger_id = ?").get(space.spaceId);
    assert.equal(stmt.amount, 750000);
    assert.equal(stmt.min_payment, 75000);
    assert.equal(stmt.account_id, accByName.get("Kartu Kredit Uji").id);

    // Transactions: all mapped, tags/base_amount/links preserved, fallback category for deleted ref.
    const txs = db.prepare("SELECT * FROM transactions WHERE ledger_id = ?").all(space.spaceId);
    assert.equal(txs.length, 8, "deleted v2 transaction must not be imported");
    const txByNote = new Map(txs.map((t) => [t.note, t]));
    assert.ok(!txByNote.has("Transaksi terhapus"));
    const makan = txByNote.get("Makan siang");
    assert.equal(makan.kind, "expense");
    assert.equal(makan.account_id, accByName.get("Tunai").id);
    assert.equal(makan.category_id, catByName.get("Makan di luar").id);
    assert.equal(makan.amount, 75000);
    assert.equal(makan.base_amount, 75000);
    assert.equal(makan.currency, "IDR");
    assert.equal(makan.rate_to_base, 1);
    assert.deepEqual(JSON.parse(makan.tag_ids), [tagByName.get("Liburan").id], "tag_ids remapped to new tag id");
    assert.equal(makan.goal_id, goal.id);
    assert.equal(makan.member_id, members[0].id);
    assert.equal(makan.approval_status, "approved");
    assert.ok(makan.version > 0);
    assert.equal(makan.deleted_at, null);

    const internet = txByNote.get("Internet Jan");
    assert.equal(internet.recurring_id, recurring.id);
    assert.equal(internet.occurrence_date, "2026-01-10");

    const gaji = txByNote.get("Gaji");
    assert.equal(gaji.kind, "income");
    assert.equal(gaji.account_id, accByName.get("Bank BCA").id);
    assert.equal(gaji.category_id, catByName.get("Gaji").id);
    assert.equal(gaji.base_amount, 5000000);
    assert.equal(gaji.member_id, members[1].id);

    const transfer = txByNote.get("Tarik tunai");
    assert.equal(transfer.kind, "transfer");
    assert.equal(transfer.account_id, accByName.get("Bank BCA").id);
    assert.equal(transfer.to_account_id, accByName.get("Tunai").id);
    assert.equal(transfer.to_amount, 1000000);
    assert.equal(transfer.category_id, null);

    const adjustment = txByNote.get("Koreksi");
    assert.equal(adjustment.kind, "adjustment");
    assert.equal(adjustment.amount, -5000);
    assert.equal(adjustment.base_amount, -5000);
    assert.equal(adjustment.category_id, null);
    assert.equal(adjustment.to_account_id, null);

    const cicilan = txByNote.get("Cicilan 1");
    assert.equal(cicilan.loan_id, loan.id);
    assert.equal(cicilan.instalment_no, 1);
    assert.equal(cicilan.account_id, accByName.get("Bank BCA").id);
    assert.equal(cicilan.category_id, catByName.get("Makan & Minum").id);

    const orig = txByNote.get("Dengan nominal asal");
    assert.equal(orig.orig_amount, 10);
    assert.equal(orig.orig_currency, "USD");
    assert.equal(orig.parent_id, makan.id, "parent_id remapped to new transaction id");

    const fallback = txByNote.get("Kategori terhapus");
    assert.equal(fallback.category_id, catByName.get("Lain-lain").id, "deleted category falls back to other_expense");

    // Receipts metadata only.
    const receipts = db.prepare("SELECT * FROM receipts WHERE ledger_id = ?").all(space.spaceId);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].tx_id, makan.id);
    assert.equal(receipts[0].mime, "image/jpeg");
    assert.equal(receipts[0].bytes, 1234);
    assert.equal(receipts[0].sha256, "a".repeat(64));

    // Settings: safe keys only, secret keys absent, row-id references remapped.
    const settings = db.prepare("SELECT * FROM settings WHERE ledger_id = ?").all(space.spaceId);
    const setByKey = new Map(settings.map((x) => [x.key, x]));
    assert.equal(settings.length, 5);
    assert.equal(JSON.parse(setByKey.get("timezone").value), "Asia/Makassar");
    assert.deepEqual(JSON.parse(setByKey.get("currencies").value), ["IDR", "USD"]);
    assert.equal(JSON.parse(setByKey.get("setup_by").value), members[0].id);
    assert.equal(JSON.parse(setByKey.get("last_account_id").value), accByName.get("Tunai").id);
    assert.equal(setByKey.get("last_account_id").member_id, members[0].id);
    assert.ok(!setByKey.has("api_secret") && !setByKey.has("auth_token"));
    for (const key of ["base_currency", "timezone", "currencies", "setup_by", "last_account_id"]) assert.ok(setByKey.has(key));

    // Currency rates: global + own rows merged (manual wins), other ledger excluded.
    const rates = db.prepare("SELECT * FROM currency_rates WHERE ledger_id = ? ORDER BY code").all(space.spaceId);
    assert.equal(rates.length, 2);
    const rateByCode = new Map(rates.map((r) => [r.code, r]));
    assert.equal(rateByCode.get("USD").rate, 15500);
    assert.equal(rateByCode.get("USD").source, "manual");
    assert.equal(rateByCode.get("EUR").rate, 17000);
    assert.ok(!rateByCode.has("GBP"), "other ledger rate must not be imported");

    // Existing personal space untouched.
    const personalLedger = db.prepare("SELECT * FROM ledgers WHERE id = ?").get(owner.personal);
    assert.equal(personalLedger.owner_user_id, owner.userId);
    assert.notEqual(owner.personal, space.spaceId);

    // /api/me sees the new space for its owner; members are mapped correctly.
    const me = await s.raw("GET", "/api/me", { cookie: owner.cookie, ledger: space.spaceId });
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.ledger.id, space.spaceId);
    assert.equal(me.body.ledger.mode, "couple");
    assert.equal(me.body.ledger.name, "Impor Keluarga");
    assert.equal(me.body.member.role, "owner");
    assert.equal(me.body.member.display_name, "Ani");
    assert.ok(me.body.spaces.some((sp) => sp.id === space.spaceId && sp.mode === "couple"));
    const meSpouse = await s.raw("GET", "/api/me", { cookie: spouse.cookie, ledger: space.spaceId });
    assert.equal(meSpouse.status, 200, JSON.stringify(meSpouse.body));
    assert.equal(meSpouse.body.member.role, "member");
    assert.equal(meSpouse.body.member.display_name, "Budi");
    const membersApi = await s.raw("GET", "/api/spaces/" + space.spaceId + "/members", { cookie: owner.cookie });
    assert.equal(membersApi.status, 200);
    assert.equal(membersApi.body.members.length, 2);
    assert.ok(membersApi.body.members.some((m) => m.email === spouse.email && m.display_name === "Budi"));

    // Transactions API returns imported rows with parsed tag_ids and base_amount.
    const txsApi = await s.raw("GET", "/api/transactions?limit=500&include_pending=1", { cookie: owner.cookie, ledger: space.spaceId });
    assert.equal(txsApi.status, 200, JSON.stringify(txsApi.body));
    assert.equal(txsApi.body.items.length, 8);
    const apiMakan = txsApi.body.items.find((t) => t.id === makan.id);
    assert.deepEqual(apiMakan.tag_ids, [tagByName.get("Liburan").id]);
    assert.equal(apiMakan.base_amount, 75000);
    assert.equal(apiMakan.approval_status, "approved");
  } finally {
    await s.close();
  }
});

test("dry-run tidak menulis apa pun (db maupun targetDbPath)", async () => {
  const s = await startServer();
  try {
    const owner = await s.register("owner", "Ani");
    createV2Fixture(s.tmp("v2.db"));
    const before = s.counts();

    const dry = await importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, mode: "couple", name: "Kering", dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.spaceId, null);
    assert.equal(dry.spaceName, "Kering");
    assert.equal(dry.imported.transactions, 8);
    assert.equal(dry.imported.members, 2);
    assert.equal(dry.imported.settings, 5);
    assert.equal(dry.imported.currency_rates, 2);
    assert.equal(dry.skipped.find((x) => x.table === "activities").count, 2);
    assert.equal(dry.skipped.find((x) => x.table === "receipt_files").count, 1);
    assert.deepEqual(s.counts(), before, "dry-run must not write through db handle");

    const dryPath = await importV2Database({ sourcePath: s.tmp("v2.db"), targetDbPath: s.dbPath, ownerEmail: owner.email, dryRun: true });
    assert.equal(dryPath.dryRun, true);
    assert.equal(dryPath.spaceId, null);
    assert.equal(dryPath.imported.transactions, 8);
    assert.deepEqual(s.counts(), before, "dry-run must not write through targetDbPath");
    const rows = s.db.prepare("SELECT COUNT(*) AS n FROM ledgers WHERE name = 'Kering'").get();
    assert.equal(Number(rows.n), 0);

    // Dry-run against a missing target path fails cleanly instead of creating it.
    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("v2.db"), targetDbPath: s.tmp("tidak-ada.db"), ownerEmail: owner.email, dryRun: true }),
      (e) => e.code === "target_not_found",
    );
    assert.ok(!fs.existsSync(s.tmp("tidak-ada.db")));
  } finally {
    await s.close();
  }
});

test("error jelas untuk pengguna/berkas hilang, rollback transaksi, dan data lama tidak tersentuh", async () => {
  const s = await startServer();
  try {
    const owner = await s.register("owner", "Ani");
    createV2Fixture(s.tmp("v2.db"));
    // Existing personal transaction that must survive untouched.
    const acc = (await s.raw("GET", "/api/accounts?limit=500", { cookie: owner.cookie, ledger: owner.personal })).body.items[0];
    const catList = (await s.raw("GET", "/api/categories?limit=500", { cookie: owner.cookie, ledger: owner.personal })).body.items;
    const cat = catList.find((c) => c.kind === "expense" && !c.parent_id);
    const push = await s.raw("POST", "/api/sync/push", {
      cookie: owner.cookie, ledger: owner.personal,
      body: { client_id: "test", ops: [{ op_id: randomUUID(), entity: "transactions", id: randomUUID(), op: "upsert", base_version: 0, data: { kind: "expense", date: owner.today, account_id: acc.id, category_id: cat.id, amount: 4321, note: "PERSONAL-KEEP" } }] },
    });
    assert.equal(push.status, 200, JSON.stringify(push.body));
    assert.equal(push.body.results[0].status, "applied");
    const before = s.counts();

    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: "tidak-ada@example.com" }),
      (e) => e instanceof ImportError && e.code === "owner_not_found" && /tidak ditemukan/i.test(e.message),
    );
    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("hilang.db"), db: s.db, ownerEmail: owner.email }),
      (e) => e instanceof ImportError && e.code === "source_not_found",
    );
    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, mode: "aneh" }),
      (e) => e.code === "invalid_mode",
    );
    const notV2 = s.tmp("bukan-v2.db");
    const rawDb = new DatabaseSync(notV2);
    rawDb.exec("CREATE TABLE foo (x TEXT)");
    rawDb.close();
    await assert.rejects(
      () => importV2Database({ sourcePath: notV2, db: s.db, ownerEmail: owner.email }),
      (e) => e.code === "not_v2",
    );
    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("v2.db"), ownerEmail: owner.email }),
      (e) => e.code === "target_required",
    );
    assert.deepEqual(s.counts(), before, "failed validations must not change target data");

    // Rollback: a late failure (receipts insert) must roll back the whole import.
    s.db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON receipts BEGIN SELECT RAISE(ABORT, 'gagal uji'); END;");
    await assert.rejects(
      () => importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, name: "Rollback" }),
      (e) => /gagal uji/.test(String(e.message)),
    );
    assert.deepEqual(s.counts(), before, "failed import must roll back ledger, members, transactions, change_log, etc.");
    assert.equal(Number(s.db.prepare("SELECT COUNT(*) AS n FROM ledgers WHERE name = 'Rollback'").get().n), 0);
    s.db.exec("DROP TRIGGER fail_receipt");

    // Existing personal data is untouched after a successful import.
    const ok = await importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, name: "Rollback" });
    assert.ok(ok.spaceId);
    const personalTx = s.db.prepare("SELECT * FROM transactions WHERE ledger_id = ? AND note = 'PERSONAL-KEEP'").get(owner.personal);
    assert.ok(personalTx);
    assert.equal(personalTx.amount, 4321);
    assert.equal(personalTx.deleted_at, null);
    const personalMemeber = s.db.prepare("SELECT * FROM members WHERE ledger_id = ?").all(owner.personal);
    assert.equal(personalMemeber.length, 1, "existing personal space membership untouched");
    assert.equal(Number(s.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(ok.spaceId).n), 8);
  } finally {
    await s.close();
  }
});

test("setiap eksekusi membuat ruang baru (duplikasi sengaja) dan CLI bekerja", async () => {
  const s = await startServer();
  try {
    const owner = await s.register("owner", "Ani");
    createV2Fixture(s.tmp("v2.db"));
    const first = await importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, name: "Impor 1" });
    const firstTx = s.db.prepare("SELECT id FROM transactions WHERE ledger_id = ? ORDER BY id").all(first.spaceId).map((r) => r.id);
    const second = await importV2Database({ sourcePath: s.tmp("v2.db"), db: s.db, ownerEmail: owner.email, name: "Impor 2" });
    assert.notEqual(first.spaceId, second.spaceId);
    assert.equal(second.imported.transactions, 8);
    assert.deepEqual(s.db.prepare("SELECT id FROM transactions WHERE ledger_id = ? ORDER BY id").all(first.spaceId).map((r) => r.id), firstTx, "first import unchanged by second run");
    const ledgersForOwner = s.db.prepare("SELECT id, name FROM ledgers WHERE owner_user_id = ? ORDER BY created_at, id").all(owner.userId);
    assert.equal(ledgersForOwner.filter((l) => l.id === first.spaceId || l.id === second.spaceId).length, 2);
    assert.equal(Number(s.db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(second.spaceId).n), 8);

    // CLI: fresh temp target DB, user inserted directly so the CLI only needs the email.
    const cliDir = fs.mkdtempSync(path.join(os.tmpdir(), "bd3-v2cli-"));
    try {
      const v2Path = path.join(cliDir, "v2.db");
      createV2Fixture(v2Path);
      const dbPath = path.join(cliDir, "data", "bendahara.db");
      const target = openDb(dbPath);
      const now = "2026-12-19T00:00:00.000Z";
      target.prepare("INSERT INTO users (id, username, display_name, email, created_at, updated_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run("01900000-0000-7000-8000-000000000001", "owner@example.com", "Ani", "owner@example.com", now, now, now);
      target.close();

      const env = { ...process.env, DATA_DIR: path.join(cliDir, "data"), DB_PATH: dbPath, LOG_LEVEL: "error", RATES_ENABLED: "0" };
      const run = await execFileP(process.execPath, ["--disable-warning=ExperimentalWarning", CLI_PATH, v2Path, "owner@example.com", "--name", "Impor CLI"], { env, timeout: 60000 });
      assert.match(run.stdout, /IMPOR V2 SELESAI/);
      assert.match(run.stdout, /transactions: 8/);
      assert.match(run.stdout, /members: 2/);
      assert.match(run.stdout, /receipt_files: 1/);
      assert.match(run.stdout, /activities: 2/);
      assert.match(run.stdout, /drafts: 1/);
      assert.match(run.stdout, /legacy_notes: 2/);

      const check = new DatabaseSync(dbPath);
      const led = check.prepare("SELECT * FROM ledgers WHERE name = 'Impor CLI'").get();
      assert.ok(led, "CLI import must create the named space");
      assert.equal(led.mode, "household", "default --mode is couple");
      assert.equal(led.owner_user_id, "01900000-0000-7000-8000-000000000001");
      assert.equal(Number(check.prepare("SELECT COUNT(*) AS n FROM transactions WHERE ledger_id = ?").get(led.id).n), 8);
      assert.equal(Number(check.prepare("SELECT COUNT(*) AS n FROM receipts WHERE ledger_id = ?").get(led.id).n), 1);
      const ledgersBefore = Number(check.prepare("SELECT COUNT(*) AS n FROM ledgers").get().n);

      // CLI --dry-run prints the plan but writes nothing.
      const dry = await execFileP(process.execPath, ["--disable-warning=ExperimentalWarning", CLI_PATH, v2Path, "owner@example.com", "--dry-run", "--mode", "personal"], { env, timeout: 60000 });
      assert.match(dry.stdout, /UJI COBA/);
      assert.match(dry.stdout, /transactions: 8/);
      assert.equal(Number(check.prepare("SELECT COUNT(*) AS n FROM ledgers").get().n), ledgersBefore);
      check.close();

      // Missing user -> non-zero exit with a clear message.
      await assert.rejects(
        () => execFileP(process.execPath, ["--disable-warning=ExperimentalWarning", CLI_PATH, v2Path, "tidak-ada@example.com"], { env, timeout: 60000 }),
        (e) => e.code === 1 && /tidak ditemukan/i.test(String(e.stderr)),
      );
    } finally {
      fs.rmSync(cliDir, { recursive: true, force: true });
    }
  } finally {
    await s.close();
  }
});
