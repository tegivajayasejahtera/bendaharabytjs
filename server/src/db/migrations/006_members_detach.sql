-- Migration 006: allow members.user_id to be NULL when a departed account's membership is detached.
-- Account deletion keeps the member row (soft-deleted, user_id NULL) so historical transactions,
-- journals and review items still resolve the member's display name; active member queries already
-- filter deleted_at IS NULL, so a detached row grants no access to the deleted account.
CREATE TABLE members_new (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  user_id TEXT,
  display_name TEXT NOT NULL,
  colour TEXT NOT NULL DEFAULT 'cat-3',
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','member','viewer')),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
INSERT INTO members_new (id, ledger_id, user_id, display_name, colour, role, sort, version, created_at, created_by, updated_at, updated_by, deleted_at)
  SELECT id, ledger_id, user_id, display_name, colour, role, sort, version, created_at, created_by, updated_at, updated_by, deleted_at FROM members;
DROP TABLE members;
ALTER TABLE members_new RENAME TO members;
CREATE UNIQUE INDEX ux_members_ledger_user ON members(ledger_id, user_id) WHERE deleted_at IS NULL;
