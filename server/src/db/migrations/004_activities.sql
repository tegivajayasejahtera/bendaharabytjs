-- Migration 004: synced activity log / audit trail (2026-12-11 feedback round, SPEC amendment A6).
-- One row per user write batch (created by the client, synced like any other row so pasangan see
-- the same log). Append-only in practice: maintenance only prunes old rows via soft delete.
CREATE TABLE activities (
  id TEXT PRIMARY KEY,
  ledger_id TEXT NOT NULL REFERENCES ledgers(id),
  -- Entity the batch touched ('transactions', 'budgets', …, 'mixed', 'conflict').
  kind TEXT NOT NULL CHECK (kind IN (
    'transactions','accounts','categories','tags','receipts','budgets','recurring','goals','loans',
    'card_statements','settings','members','ledgers','mixed','conflict'
  )),
  -- What the batch did: created / updated / deleted, or 'mixed' when it did more than one.
  action TEXT NOT NULL CHECK (action IN ('created','updated','deleted','mixed')),
  summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 500),
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail)),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  version INTEGER NOT NULL, created_at TEXT NOT NULL, created_by TEXT, updated_at TEXT NOT NULL, updated_by TEXT, deleted_at TEXT
);
CREATE INDEX ix_activities_ledger_created ON activities(ledger_id, created_at DESC);
