-- 007_notifications: Web Push subscriptions and delivery dedupe for the reminder job.
-- Subscriptions are per user + device (endpoint), optionally scoped to the space active when
-- the device subscribed. No secrets are exposed through the API (keys stay server-side).
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  ledger_id TEXT,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  UNIQUE (user_id, endpoint)
);
CREATE INDEX ix_push_subscriptions_user ON push_subscriptions(user_id, ledger_id);

-- One row per reminder that was actually delivered (at least one subscription accepted it).
-- UNIQUE(user_id, dedupe_key) makes the periodic job idempotent across restarts.
CREATE TABLE push_deliveries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  ledger_id TEXT,
  dedupe_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX ix_push_deliveries_sent ON push_deliveries(sent_at);
