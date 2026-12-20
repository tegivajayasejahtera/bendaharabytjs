-- 005_v3: accounts/sessions, spaces, approvals, couple features, assets, gamification.
-- Internal v2 enums stay compatible: ledgers.mode keeps single|household|organisation and members.role
-- keeps owner|admin|member|viewer; the API maps them to personal|couple|business and owner|manager|admin.

ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN password_hash TEXT;
ALTER TABLE users ADD COLUMN pin_hash TEXT;
ALTER TABLE users ADD COLUMN pin_timeout_minutes INTEGER NOT NULL DEFAULT 5 CHECK (pin_timeout_minutes BETWEEN 1 AND 1440);
ALTER TABLE users ADD COLUMN updated_at TEXT;
CREATE UNIQUE INDEX ux_users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  pin_ok_at TEXT,
  user_agent TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ix_sessions_user ON sessions(user_id, expires_at);

CREATE TABLE space_unlocks (
  session_id TEXT NOT NULL,
  ledger_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  PRIMARY KEY (session_id, ledger_id)
);

ALTER TABLE ledgers ADD COLUMN owner_user_id TEXT;
ALTER TABLE ledgers ADD COLUMN logo TEXT NOT NULL DEFAULT '';
ALTER TABLE ledgers ADD COLUMN profile TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ledgers ADD COLUMN approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0,1));
ALTER TABLE ledgers ADD COLUMN approval_threshold INTEGER NOT NULL DEFAULT 0 CHECK (approval_threshold >= 0);
ALTER TABLE ledgers ADD COLUMN review_threshold INTEGER NOT NULL DEFAULT 0 CHECK (review_threshold >= 0);
ALTER TABLE ledgers ADD COLUMN org_pin_hash TEXT;
ALTER TABLE ledgers ADD COLUMN org_pin_timeout_minutes INTEGER NOT NULL DEFAULT 5 CHECK (org_pin_timeout_minutes BETWEEN 1 AND 1440);
ALTER TABLE ledgers ADD COLUMN prive_account_id TEXT;

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  code TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_by TEXT,
  used_at TEXT,
  revoked_at TEXT
);
CREATE UNIQUE INDEX ux_invites_code_active ON invites(code) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX ix_invites_ledger ON invites(ledger_id, created_at DESC);

-- Members can be removed and re-invited: uniqueness only among live memberships.
DROP INDEX IF EXISTS ux_members_ledger_user;
CREATE UNIQUE INDEX ux_members_ledger_user ON members(ledger_id, user_id) WHERE deleted_at IS NULL;

-- Settings need a per-space primary key. Rebuild without FK dependants (none reference settings).
CREATE TABLE settings_v3 (
  id TEXT NOT NULL,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  member_id TEXT,
  key TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT,
  PRIMARY KEY (ledger_id, id)
);
INSERT INTO settings_v3 (id, ledger_id, member_id, key, value, version, created_at, created_by, updated_at, updated_by, deleted_at)
  SELECT id, ledger_id, member_id, key, value, version, created_at, created_by, updated_at, updated_by, deleted_at FROM settings;
DROP TABLE settings;
ALTER TABLE settings_v3 RENAME TO settings;

-- Categories: add budget_group and the owner capital/draw system categories.
ALTER TABLE categories RENAME TO categories_old;
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  parent_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'circle-ellipsis',
  colour TEXT NOT NULL DEFAULT 'cat-0',
  system_key TEXT CHECK (system_key IN ('fee','other_expense','other_income','owner_capital','owner_draw')),
  budget_group TEXT CHECK (budget_group IS NULL OR budget_group IN ('need','want','saving')),
  sort INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
INSERT INTO categories (id, ledger_id, parent_id, kind, name, icon, colour, system_key, sort, archived, version, created_at, created_by, updated_at, updated_by, deleted_at)
  SELECT id, ledger_id, parent_id, kind, name, icon, colour, system_key, sort, archived, version, created_at, created_by, updated_at, updated_by, deleted_at FROM categories_old;
DROP TABLE categories_old;
CREATE INDEX ix_categories_ledger ON categories(ledger_id, kind, parent_id, sort);
CREATE UNIQUE INDEX ux_categories_system ON categories(ledger_id, system_key) WHERE system_key IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE transactions ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('approved','pending','rejected'));
ALTER TABLE transactions ADD COLUMN approved_by TEXT;
ALTER TABLE transactions ADD COLUMN approved_at TEXT;
ALTER TABLE transactions ADD COLUMN rejection_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE transactions ADD COLUMN seen_by TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(seen_by));
ALTER TABLE transactions ADD COLUMN appreciated_by TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(appreciated_by));
CREATE INDEX ix_tx_approval ON transactions(ledger_id, approval_status) WHERE approval_status <> 'approved';

CREATE TABLE schedule_events (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  title TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT, end_time TEXT,
  member_id TEXT, estimated_amount INTEGER NOT NULL DEFAULT 0 CHECK (estimated_amount >= 0),
  note TEXT NOT NULL DEFAULT '', created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_schedule_date ON schedule_events(ledger_id, date);

CREATE TABLE journal_entries (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared','private')),
  author_member_id TEXT NOT NULL, prompt_key TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_journal_created ON journal_entries(ledger_id, created_at DESC);

CREATE TABLE info_items (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'catatan',
  content TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'shared' CHECK (visibility IN ('shared','private')),
  owner_member_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_info_ledger ON info_items(ledger_id, updated_at DESC);

CREATE TABLE simulations (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  title TEXT NOT NULL, months INTEGER NOT NULL CHECK (months BETWEEN 1 AND 600),
  option_a_label TEXT NOT NULL, option_a_upfront INTEGER NOT NULL DEFAULT 0 CHECK (option_a_upfront >= 0), option_a_monthly INTEGER NOT NULL DEFAULT 0 CHECK (option_a_monthly >= 0),
  option_b_label TEXT NOT NULL, option_b_upfront INTEGER NOT NULL DEFAULT 0 CHECK (option_b_upfront >= 0), option_b_monthly INTEGER NOT NULL DEFAULT 0 CHECK (option_b_monthly >= 0),
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_simulations_ledger ON simulations(ledger_id, created_at DESC);

CREATE TABLE assets (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  kind TEXT NOT NULL DEFAULT 'fixed' CHECK (kind IN ('fixed')),
  name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'lainnya',
  icon TEXT NOT NULL DEFAULT 'box', colour TEXT NOT NULL DEFAULT 'cat-3',
  purchase_value INTEGER NOT NULL CHECK (purchase_value >= 0), purchase_date TEXT NOT NULL,
  current_value INTEGER CHECK (current_value IS NULL OR current_value >= 0),
  depreciation_method TEXT NOT NULL DEFAULT 'straight_line' CHECK (depreciation_method IN ('none','straight_line','declining')),
  depreciation_rate REAL NOT NULL DEFAULT 0 CHECK (depreciation_rate >= 0 AND depreciation_rate <= 100),
  useful_life_months INTEGER CHECK (useful_life_months IS NULL OR useful_life_months BETWEEN 1 AND 1200),
  ownership_share REAL NOT NULL DEFAULT 100 CHECK (ownership_share > 0 AND ownership_share <= 100),
  liability_account_id TEXT, note TEXT NOT NULL DEFAULT '',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_assets_ledger ON assets(ledger_id, created_at DESC);

CREATE TABLE investments (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  type TEXT NOT NULL CHECK (type IN ('stock','mutual_fund','etf','bond','crypto','gold','silver')),
  symbol TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'unit',
  price_source TEXT NOT NULL DEFAULT 'manual' CHECK (price_source IN ('manual','yahoo','coingecko','goldapi')),
  quantity REAL NOT NULL DEFAULT 0 CHECK (quantity >= 0), avg_cost REAL NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
  current_price REAL CHECK (current_price IS NULL OR current_price >= 0), price_updated_at TEXT,
  target_pct REAL CHECK (target_pct IS NULL OR (target_pct >= 0 AND target_pct <= 100)),
  account_id TEXT, note TEXT NOT NULL DEFAULT '',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_investments_ledger ON investments(ledger_id, type);

CREATE TABLE investment_trades (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), investment_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('buy','sell','dividend')),
  date TEXT NOT NULL, quantity REAL NOT NULL DEFAULT 0 CHECK (quantity >= 0), price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0), note TEXT NOT NULL DEFAULT '',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);
CREATE INDEX ix_inv_trades_inv ON investment_trades(ledger_id, investment_id, date);

CREATE TABLE dca_plans (
  id TEXT PRIMARY KEY, ledger_id TEXT NOT NULL REFERENCES ledgers(id), investment_id TEXT,
  name TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly')), day_of_month INTEGER, weekday INTEGER,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), note TEXT NOT NULL DEFAULT '',
  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
);

CREATE TABLE price_cache (
  cache_key TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK (json_valid(value)),
  fetched_at TEXT NOT NULL
);

CREATE TABLE activity_days (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);

CREATE TABLE badges (
  user_id TEXT NOT NULL,
  badge_key TEXT NOT NULL,
  earned_at TEXT NOT NULL,
  PRIMARY KEY (user_id, badge_key)
);
