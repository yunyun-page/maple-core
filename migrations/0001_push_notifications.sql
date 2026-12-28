-- Web Push subscriptions and delivery deduplication ledger (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint_hash TEXT PRIMARY KEY,
  endpoint_url TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  prefs_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_deliveries (
  endpoint_hash TEXT NOT NULL,
  event_key TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (endpoint_hash, event_key)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_updated_at
  ON push_subscriptions(updated_at);
