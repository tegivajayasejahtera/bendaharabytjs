-- Bendahara v2 schema (SPEC §4.3). Applied by migration 001_init.
PRAGMA foreign_keys = ON;

CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE ledgers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'household' CHECK (mode IN ('household','single','organisation')),
  base_currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(base_currency) = 3),
  setup_completed_at TEXT,
  purged_seq INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  user_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  colour TEXT NOT NULL DEFAULT 'cat-3',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','viewer')),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX ux_members_ledger_user ON members(ledger_id, user_id);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('cash','bank','ewallet','credit_card','loan_payable','loan_receivable')),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (length(currency) = 3),
  opening_balance INTEGER NOT NULL DEFAULT 0,
  opening_date TEXT NOT NULL,
  owner_member_id TEXT,
  icon TEXT NOT NULL DEFAULT 'wallet',
  colour TEXT NOT NULL DEFAULT 'cat-0',
  include_in_total INTEGER NOT NULL DEFAULT 1 CHECK (include_in_total IN (0,1)),
  credit_limit INTEGER,
  limit_group TEXT,                                 -- non-empty = cards sharing one credit-limit pool (migration 003)
  statement_day INTEGER CHECK (statement_day BETWEEN 1 AND 31),
  due_day INTEGER CHECK (due_day BETWEEN 1 AND 31),
  min_payment_pct REAL NOT NULL DEFAULT 10 CHECK (min_payment_pct BETWEEN 0 AND 100),
  min_payment_floor INTEGER NOT NULL DEFAULT 50000,
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK (kind <> 'credit_card' OR (credit_limit > 0 AND statement_day IS NOT NULL AND due_day IS NOT NULL))
);
CREATE INDEX ix_accounts_ledger ON accounts(ledger_id, sort);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  parent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'circle-ellipsis',
  colour TEXT NOT NULL DEFAULT 'cat-0',
  system_key TEXT CHECK (system_key IN ('fee','other_expense','other_income')),
  sort INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE INDEX ix_categories_ledger ON categories(ledger_id, kind, parent_id, sort);
CREATE UNIQUE INDEX ux_categories_system ON categories(ledger_id, system_key) WHERE system_key IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  name TEXT NOT NULL,
  colour TEXT NOT NULL DEFAULT 'cat-0',
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE UNIQUE INDEX ux_tags_name ON tags(ledger_id, name COLLATE NOCASE) WHERE deleted_at IS NULL;

CREATE TABLE transactions (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer','adjustment')),
  date TEXT NOT NULL,
  account_id TEXT NOT NULL,
  to_account_id TEXT,
  category_id TEXT,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  rate_to_base REAL NOT NULL DEFAULT 1 CHECK (rate_to_base > 0),
  base_amount INTEGER NOT NULL,
  to_amount INTEGER,
  orig_amount INTEGER,
  orig_currency TEXT,
  member_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  tag_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tag_ids)),
  parent_id TEXT,
  recurring_id TEXT, occurrence_date TEXT,
  loan_id TEXT, instalment_no INTEGER,
  goal_id TEXT,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((kind IN ('expense','income') AND category_id IS NOT NULL AND to_account_id IS NULL AND amount > 0)
      OR (kind = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id AND category_id IS NULL AND amount > 0 AND to_amount > 0)
      OR (kind = 'adjustment' AND category_id IS NULL AND to_account_id IS NULL AND amount <> 0)),
  CHECK ((orig_amount IS NULL) = (orig_currency IS NULL)),
  CHECK ((recurring_id IS NULL) = (occurrence_date IS NULL)),
  CHECK ((loan_id IS NULL) = (instalment_no IS NULL))
);
CREATE INDEX ix_tx_date ON transactions(ledger_id, date DESC, created_at DESC);
CREATE INDEX ix_tx_account ON transactions(ledger_id, account_id, date);
CREATE INDEX ix_tx_to_account ON transactions(ledger_id, to_account_id, date) WHERE to_account_id IS NOT NULL;
CREATE INDEX ix_tx_category ON transactions(ledger_id, category_id, date) WHERE category_id IS NOT NULL;
CREATE INDEX ix_tx_recurring ON transactions(ledger_id, recurring_id, occurrence_date) WHERE recurring_id IS NOT NULL;
CREATE INDEX ix_tx_loan ON transactions(ledger_id, loan_id, instalment_no) WHERE loan_id IS NOT NULL;
CREATE INDEX ix_tx_goal ON transactions(ledger_id, goal_id) WHERE goal_id IS NOT NULL;
CREATE INDEX ix_tx_parent ON transactions(parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE receipts (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  tx_id TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp')),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 307200),
  width INTEGER NOT NULL, height INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE INDEX ix_receipts_tx ON receipts(ledger_id, tx_id);

CREATE TABLE budgets (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  category_id TEXT NOT NULL,
  month TEXT NOT NULL CHECK (month = '*' OR month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  carry_over INTEGER NOT NULL DEFAULT 0 CHECK (carry_over IN (0,1)),
  start_month TEXT,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((month = '*') = (start_month IS NOT NULL))
);
CREATE INDEX ix_budgets_cat ON budgets(ledger_id, category_id, month);

CREATE TABLE recurring (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  account_id TEXT NOT NULL,
  to_account_id TEXT,
  category_id TEXT,
  member_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  freq TEXT NOT NULL CHECK (freq IN ('daily','weekly','monthly','yearly')),
  interval INTEGER NOT NULL DEFAULT 1 CHECK (interval BETWEEN 1 AND 24),
  day_of_month INTEGER CHECK (day_of_month BETWEEN 1 AND 31),
  weekday INTEGER CHECK (weekday BETWEEN 1 AND 7),
  month_of_year INTEGER CHECK (month_of_year BETWEEN 1 AND 12),
  start_date TEXT NOT NULL,
  end_date TEXT,
  remind_days INTEGER NOT NULL DEFAULT 3 CHECK (remind_days BETWEEN 0 AND 30),
  skipped_dates TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(skipped_dates)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK ((kind = 'transfer') = (to_account_id IS NOT NULL)),
  CHECK ((kind = 'transfer') = (category_id IS NULL))
);

CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  name TEXT NOT NULL,
  target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  target_date TEXT,
  account_id TEXT,
  initial_amount INTEGER NOT NULL DEFAULT 0,
  icon TEXT NOT NULL DEFAULT 'target',
  colour TEXT NOT NULL DEFAULT 'cat-2',
  achieved_at TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);

CREATE TABLE loans (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  account_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('payable','receivable')),
  counterparty TEXT NOT NULL,
  principal INTEGER NOT NULL CHECK (principal > 0),
  annual_rate REAL NOT NULL DEFAULT 0 CHECK (annual_rate >= 0 AND annual_rate <= 100),
  method TEXT NOT NULL DEFAULT 'none' CHECK (method IN ('annuity','flat','none')),
  term_months INTEGER CHECK (term_months BETWEEN 1 AND 600),
  instalment INTEGER CHECK (instalment > 0),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  start_date TEXT NOT NULL,
  first_instalment_no INTEGER NOT NULL DEFAULT 1,
  pay_account_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  closed_at TEXT,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  CHECK (term_months IS NOT NULL OR instalment IS NOT NULL)
);
CREATE UNIQUE INDEX ux_loans_account ON loans(ledger_id, account_id) WHERE deleted_at IS NULL;

CREATE TABLE card_statements (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  account_id TEXT NOT NULL,
  period_end TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  min_payment INTEGER CHECK (min_payment >= 0),
  due_date TEXT NOT NULL,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);

CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  member_id TEXT,
  key TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);

CREATE TABLE currency_rates (
  ledger_id TEXT NOT NULL,
  date TEXT NOT NULL,
  code TEXT NOT NULL CHECK (length(code) = 3),
  rate REAL NOT NULL CHECK (rate > 0),
  source TEXT NOT NULL CHECK (source IN ('auto','manual')),
  fetched_at TEXT NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (ledger_id, date, code)
);
CREATE INDEX ix_rates_code ON currency_rates(code, date DESC);

CREATE TABLE change_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('upsert','delete')),
  member_id TEXT,
  at TEXT NOT NULL
);
CREATE INDEX ix_change_ledger_seq ON change_log(ledger_id, seq);

CREATE TABLE applied_ops (
  op_id TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  row_id TEXT NOT NULL,
  status TEXT NOT NULL,
  result TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (ledger_id, op_id)
);
CREATE INDEX ix_applied_at ON applied_ops(at);

INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1');
