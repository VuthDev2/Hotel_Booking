import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

let cachedDb: DatabaseSync | null = null

const SQLITE_DDL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  payout_currency TEXT NOT NULL DEFAULT 'USD',
  payout_account_mask TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  telegram_user_id INTEGER UNIQUE,
  telegram_username TEXT,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE,
  avatar_initials TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS org_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  mfa_secret TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, org_id, role)
);

CREATE TABLE IF NOT EXISTS hotels (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  timezone TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  rating REAL NOT NULL DEFAULT 4.8,
  review_count INTEGER NOT NULL DEFAULT 0,
  amenities_json TEXT NOT NULL DEFAULT '[]',
  cancellation_cutoff_hours INTEGER NOT NULL DEFAULT 48,
  cancellation_policy TEXT NOT NULL DEFAULT 'FREE_48H',
  description TEXT NOT NULL,
  image_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LIVE',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS room_types (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  max_occupancy INTEGER NOT NULL,
  total_units INTEGER NOT NULL,
  base_rate_cents INTEGER NOT NULL,
  meal_plan TEXT NOT NULL DEFAULT 'ROOM_ONLY',
  amenities_json TEXT NOT NULL DEFAULT '[]',
  color_token TEXT NOT NULL DEFAULT 'room-sage'
);

CREATE TABLE IF NOT EXISTS rate_plans (
  id TEXT PRIMARY KEY,
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  meal_plan TEXT NOT NULL DEFAULT 'ROOM_ONLY',
  cancellation_policy TEXT NOT NULL DEFAULT 'FREE_48H',
  los_min_nights INTEGER NOT NULL DEFAULT 3,
  los_discount_bps INTEGER NOT NULL DEFAULT 1000,
  tax_rate_bps INTEGER NOT NULL DEFAULT 1000,
  vat_rate_bps INTEGER NOT NULL DEFAULT 1000,
  accommodation_tax_bps INTEGER NOT NULL DEFAULT 0,
  service_fee_bps INTEGER NOT NULL DEFAULT 600,
  is_default INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS room_inventory_days (
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  stay_date TEXT NOT NULL,
  available_units INTEGER NOT NULL CHECK (available_units >= 0),
  rate_cents INTEGER NOT NULL CHECK (rate_cents > 0),
  is_blackout INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (room_type_id, stay_date)
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  org_id TEXT NOT NULL REFERENCES organizations(id),
  hotel_id TEXT NOT NULL REFERENCES hotels(id),
  room_type_id TEXT NOT NULL REFERENCES room_types(id),
  rate_plan_id TEXT NOT NULL REFERENCES rate_plans(id),
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  nights INTEGER NOT NULL,
  guests INTEGER NOT NULL,
  rooms_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  subtotal_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  vat_cents INTEGER NOT NULL DEFAULT 0,
  accommodation_tax_cents INTEGER NOT NULL DEFAULT 0,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  promo_code TEXT,
  attribution_source TEXT,
  hold_expires_at TEXT,
  voucher_qr_payload TEXT,
  fpcs_status TEXT NOT NULL DEFAULT 'PENDING',
  room_number TEXT,
  housekeeping_status TEXT NOT NULL DEFAULT 'CLEAN',
  cancellation_penalty_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_status_expiry ON bookings (status, hold_expires_at);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_org ON bookings (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  route TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (key, route, actor_id)
);

CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_intent_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  client_secret TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  signature_valid INTEGER NOT NULL,
  status TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, event_id)
);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  id TEXT PRIMARY KEY,
  org_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  UNIQUE (org_id, code, currency)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  booking_id TEXT REFERENCES bookings(id),
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ledger_journal ON ledger_entries (journal_id);

CREATE TABLE IF NOT EXISTS payout_batches (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  settled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
  hotel_id TEXT NOT NULL REFERENCES hotels(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  reply TEXT,
  replied_at TEXT,
  moderated_status TEXT NOT NULL DEFAULT 'PUBLISHED',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  org_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  request_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fraud_signals (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  booking_id TEXT REFERENCES bookings(id),
  signal_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  details TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bot_notifications (
  id TEXT PRIMARY KEY,
  telegram_user_id INTEGER,
  booking_id TEXT REFERENCES bookings(id),
  event_type TEXT NOT NULL,
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SENT',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS folio_charges (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  posted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`

export function initSchema(db: DatabaseSync): void {
  db.exec(SQLITE_DDL)
  const alterStatements = [
    'ALTER TABLE rate_plans ADD COLUMN vat_rate_bps INTEGER NOT NULL DEFAULT 1000',
    'ALTER TABLE rate_plans ADD COLUMN accommodation_tax_bps INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE bookings ADD COLUMN vat_cents INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE bookings ADD COLUMN accommodation_tax_cents INTEGER NOT NULL DEFAULT 0',
    "ALTER TABLE bookings ADD COLUMN fpcs_status TEXT NOT NULL DEFAULT 'PENDING'",
    'ALTER TABLE bookings ADD COLUMN room_number TEXT',
    "ALTER TABLE bookings ADD COLUMN housekeeping_status TEXT NOT NULL DEFAULT 'CLEAN'",
    'ALTER TABLE users ADD COLUMN nationality TEXT',
    'ALTER TABLE users ADD COLUMN passport_last4 TEXT',
  ]
  for (const sql of alterStatements) {
    try {
      db.exec(sql)
    } catch {
      // Column already exists
    }
  }
}

export function getDb(): DatabaseSync {
  if (cachedDb) return cachedDb
  const customPath = process.env.STAYWISE_DB_PATH
  if (customPath === ':memory:') {
    const db = new DatabaseSync(':memory:')
    initSchema(db)
    cachedDb = db
    return db
  }

  const dbPath = customPath || path.join(process.cwd(), '.data', 'staywise.db')
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  initSchema(db)
  cachedDb = db
  return db
}

export function resetDbForTests(db?: DatabaseSync): DatabaseSync {
  if (db) {
    cachedDb = db
    initSchema(db)
    return db
  }
  const mem = new DatabaseSync(':memory:')
  initSchema(mem)
  cachedDb = mem
  return mem
}

/**
 * Executes `fn` inside an ACID IMMEDIATE transaction, guaranteeing serialized
 * write isolation and atomic rollback on any thrown error.
 */
export function withTransaction<T>(fn: (db: DatabaseSync) => T, targetDb?: DatabaseSync): T {
  const db = targetDb ?? getDb()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw error
  }
}
