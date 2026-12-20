-- Migration 002: scope applied_ops idempotency by ledger_id (composite PK).
-- applied_ops was keyed by op_id alone; re-key to (ledger_id, op_id) so the same op_id
-- in two ledgers is no longer a collision. Backfill any empty ledger_id defensively first.
UPDATE applied_ops SET ledger_id = 'default' WHERE ledger_id IS NULL OR ledger_id = '';

CREATE TABLE applied_ops_new (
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

INSERT INTO applied_ops_new (op_id, ledger_id, member_id, entity, row_id, status, result, at)
  SELECT op_id, ledger_id, member_id, entity, row_id, status, result, at FROM applied_ops;

DROP TABLE applied_ops;
ALTER TABLE applied_ops_new RENAME TO applied_ops;
CREATE INDEX ix_applied_at ON applied_ops(at);
