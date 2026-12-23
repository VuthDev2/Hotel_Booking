-- ============================================================================
-- SRS-THB-2.0-GA: Telegram Hotel Booking System
-- PostgreSQL 16+ Production Schema (All 16 Core Tables + Auth/Fraud/Bot)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Organizations (Multi-tenant hotelier groups)
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  payout_currency TEXT NOT NULL DEFAULT 'USD',
  payout_account_mask TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users (Guests + Staff, bound to Telegram identity)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  telegram_user_id BIGINT UNIQUE,
  telegram_username TEXT,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT,
  avatar_initials TEXT NOT NULL,
  nationality TEXT,
  passport_last4 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Organization Memberships (Org-scoped RBAC + MFA)
CREATE TABLE IF NOT EXISTS org_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('GUEST', 'HOTEL_OPERATOR', 'FINANCE_SUPPORT', 'PLATFORM_ADMIN')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, org_id, role)
);

-- 4. Hotels
CREATE TABLE IF NOT EXISTS hotels (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  timezone TEXT NOT NULL, -- IANA timezone, e.g. 'Asia/Tokyo'
  currency TEXT NOT NULL DEFAULT 'USD',
  rating NUMERIC(3,2) NOT NULL DEFAULT 4.80,
  review_count INTEGER NOT NULL DEFAULT 0,
  amenities_json TEXT NOT NULL DEFAULT '[]',
  cancellation_cutoff_hours INTEGER NOT NULL DEFAULT 48,
  cancellation_policy TEXT NOT NULL DEFAULT 'FREE_48H' CHECK (cancellation_policy IN ('FREE_48H', 'MODERATE_24H', 'NON_REFUNDABLE')),
  description TEXT NOT NULL,
  image_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LIVE' CHECK (status IN ('DRAFT', 'LIVE', 'PAUSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Room Types
CREATE TABLE IF NOT EXISTS room_types (
  id TEXT PRIMARY KEY,
  hotel_id TEXT NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  max_occupancy INTEGER NOT NULL CHECK (max_occupancy > 0),
  total_units INTEGER NOT NULL CHECK (total_units >= 0),
  base_rate_cents INTEGER NOT NULL CHECK (base_rate_cents > 0),
  meal_plan TEXT NOT NULL DEFAULT 'ROOM_ONLY' CHECK (meal_plan IN ('ROOM_ONLY', 'BREAKFAST_INCLUDED', 'HALF_BOARD')),
  amenities_json TEXT NOT NULL DEFAULT '[]',
  color_token TEXT NOT NULL DEFAULT 'room-sage'
);

-- 6. Rate Plans (LOS & Promo rules)
CREATE TABLE IF NOT EXISTS rate_plans (
  id TEXT PRIMARY KEY,
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  meal_plan TEXT NOT NULL DEFAULT 'ROOM_ONLY',
  cancellation_policy TEXT NOT NULL DEFAULT 'FREE_48H',
  los_min_nights INTEGER NOT NULL DEFAULT 3,
  los_discount_bps INTEGER NOT NULL DEFAULT 1000, -- 10% = 1000 bps
  tax_rate_bps INTEGER NOT NULL DEFAULT 1000,     -- 10% tax
  vat_rate_bps INTEGER NOT NULL DEFAULT 1000,     -- 10% Cambodia VAT
  accommodation_tax_bps INTEGER NOT NULL DEFAULT 0, -- 2% Cambodia Accom Tax
  service_fee_bps INTEGER NOT NULL DEFAULT 600,   -- 6% platform fee
  is_default BOOLEAN NOT NULL DEFAULT TRUE
);

-- 7. Room Inventory Days (Deterministic row locking target: (room_type_id, stay_date))
CREATE TABLE IF NOT EXISTS room_inventory_days (
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  stay_date DATE NOT NULL,
  available_units INTEGER NOT NULL CHECK (available_units >= 0),
  rate_cents INTEGER NOT NULL CHECK (rate_cents > 0),
  is_blackout BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (room_type_id, stay_date)
);

-- 8. Bookings (Full SRS State Machine)
CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  reference_code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  org_id TEXT NOT NULL REFERENCES organizations(id),
  hotel_id TEXT NOT NULL REFERENCES hotels(id),
  room_type_id TEXT NOT NULL REFERENCES room_types(id),
  rate_plan_id TEXT NOT NULL REFERENCES rate_plans(id),
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  nights INTEGER NOT NULL CHECK (nights > 0),
  guests INTEGER NOT NULL CHECK (guests > 0),
  rooms_count INTEGER NOT NULL DEFAULT 1 CHECK (rooms_count > 0),
  status TEXT NOT NULL CHECK (status IN (
    'HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED',
    'CHECKED_IN', 'NO_SHOW', 'COMPLETED',
    'MODIFICATION_PENDING', 'DISPUTED', 'REFUND_PENDING', 'REFUNDED'
  )),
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
  hold_expires_at TIMESTAMPTZ,
  voucher_qr_payload TEXT,
  fpcs_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (fpcs_status IN ('PENDING', 'REGISTERED', 'CHECKED_OUT')),
  room_number TEXT,
  housekeeping_status TEXT NOT NULL DEFAULT 'CLEAN' CHECK (housekeeping_status IN ('CLEAN', 'INSPECTED', 'DIRTY', 'OUT_OF_ORDER')),
  cancellation_penalty_cents INTEGER NOT NULL DEFAULT 0,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_status_expiry ON bookings (status, hold_expires_at);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_org ON bookings (org_id, created_at DESC);

-- 9. Idempotency Keys
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT NOT NULL,
  route TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (key, route, actor_id)
);

-- 10. Payment Intents
CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram_payments', 'stripe', 'local_rails')),
  provider_intent_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('REQUIRES_PAYMENT', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  client_secret TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Webhook Events (Signature-verified & deduplicated)
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROCESSED', 'DUPLICATE', 'REJECTED', 'FAILED')),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);

-- 12. Ledger Accounts (Double-entry chart of accounts)
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id TEXT PRIMARY KEY,
  org_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'REVENUE', 'EXPENSE')),
  currency TEXT NOT NULL DEFAULT 'USD',
  UNIQUE (org_id, code, currency)
);

-- 13. Ledger Entries (Immutable double-entry journal lines)
CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
  booking_id TEXT REFERENCES bookings(id),
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_journal ON ledger_entries (journal_id);

-- 14. Payout Batches
CREATE TABLE IF NOT EXISTS payout_batches (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. Reviews (Restricted to COMPLETED stays)
CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
  hotel_id TEXT NOT NULL REFERENCES hotels(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  reply TEXT,
  replied_at TIMESTAMPTZ,
  moderated_status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (moderated_status IN ('PUBLISHED', 'HIDDEN', 'FLAGGED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. Audit Logs (Immutable operational trail)
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  org_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  request_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Supporting Tables: Fraud Signals & Bot Notifications
CREATE TABLE IF NOT EXISTS fraud_signals (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  booking_id TEXT REFERENCES bookings(id),
  signal_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'REVIEWED', 'DISMISSED')),
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bot_notifications (
  id TEXT PRIMARY KEY,
  telegram_user_id BIGINT,
  booking_id TEXT REFERENCES bookings(id),
  event_type TEXT NOT NULL,
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SENT' CHECK (status IN ('QUEUED', 'SENT', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
