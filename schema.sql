-- SAMCORP GAME STORE — Relational Database Schema
-- Compatible with Cloudflare D1 (SQLite) and adaptable for PostgreSQL.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone_number TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  store_channel TEXT NOT NULL DEFAULT 'games',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  developer TEXT NOT NULL,
  publisher TEXT NOT NULL,
  category TEXT NOT NULL,
  release_date TEXT NOT NULL,
  featured INTEGER NOT NULL DEFAULT 0,
  is_latest INTEGER NOT NULL DEFAULT 0,
  is_demo_data INTEGER NOT NULL DEFAULT 1,
  short_description TEXT NOT NULL,
  full_description TEXT NOT NULL,
  cover_image TEXT NOT NULL,
  hero_image TEXT NOT NULL,
  screenshots_json TEXT NOT NULL,
  video_url TEXT,
  features_json TEXT NOT NULL,
  system_requirements_json TEXT NOT NULL,
  update_history_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_editions (
  id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  label TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('Windows', 'Android')),
  tier TEXT NOT NULL CHECK (tier IN ('Lite', 'Full')),
  price_ksh INTEGER NOT NULL DEFAULT 0,
  version TEXT NOT NULL,
  release_date TEXT NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  availability TEXT NOT NULL CHECK (availability IN ('available', 'coming-soon')),
  file_size_label TEXT NOT NULL,
  file_size_bytes INTEGER,
  private_file_key TEXT,
  storage_provider TEXT NOT NULL DEFAULT 'none',
  r2_object_key TEXT,
  has_uploaded_build INTEGER NOT NULL DEFAULT 0,
  is_demo_build INTEGER NOT NULL DEFAULT 1,
  checksum_sha256 TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_id, id),
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  game_id TEXT NOT NULL,
  game_title TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  edition_label TEXT NOT NULL,
  amount_ksh INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES',
  channel TEXT NOT NULL CHECK (channel IN ('mpesa', 'card', 'paypal', 'google_pay', 'apple_pay')),
  processor TEXT NOT NULL DEFAULT 'paystack',
  processor_order_id TEXT UNIQUE,
  processor_transaction_id TEXT UNIQUE,
  settlement_currency TEXT NOT NULL DEFAULT 'KES',
  settlement_amount TEXT,
  authorization_url TEXT,
  idempotency_key TEXT UNIQUE,
  mpesa_phone TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed', 'unconfigured')),
  paystack_status_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (game_id) REFERENCES games(id)
);

CREATE TABLE IF NOT EXISTS library_entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  order_id TEXT,
  granted_at TEXT NOT NULL,
  installed_version TEXT NOT NULL,
  UNIQUE (user_id, game_id, edition_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS wishlist (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  added_at TEXT NOT NULL,
  UNIQUE (user_id, game_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS download_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  customer_email TEXT,
  game_id TEXT NOT NULL,
  game_title TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  edition_label TEXT NOT NULL,
  platform TEXT NOT NULL,
  version TEXT NOT NULL,
  is_demo INTEGER NOT NULL,
  downloaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  published_at TEXT NOT NULL,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  game_title TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'in-review', 'resolved')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_config (
  id TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
