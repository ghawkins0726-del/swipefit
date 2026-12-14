-- 0001_baseline.sql
-- Extracted from src/lib/db.ts initDb(). Every statement is idempotent
-- (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS) so it is safe to run against
-- a database that already has some or all of these objects.

-- ── Users ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL,
  bio TEXT DEFAULT '',
  created_at BIGINT NOT NULL,
  total_likes INT DEFAULT 0,
  total_listings INT DEFAULT 0,
  is_premium BOOLEAN DEFAULT FALSE,
  premium_until BIGINT,
  stripe_customer_id TEXT,
  stripe_account_id TEXT,
  stripe_account_ready BOOLEAN DEFAULT FALSE
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_until BIGINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_account_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_account_ready BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_reputation FLOAT DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_strikes INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_sizes TEXT;

-- ── Follows ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT NOT NULL,
  following_id TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (follower_id, following_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower_id);
CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id);

-- ── Items ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL,
  seller_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  price FLOAT NOT NULL,
  original_price FLOAT,
  images TEXT NOT NULL,
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL,
  styles TEXT NOT NULL,
  colors TEXT NOT NULL,
  size TEXT NOT NULL,
  brand TEXT NOT NULL,
  condition TEXT NOT NULL,
  price_range INT NOT NULL,
  created_at BIGINT NOT NULL,
  likes INT DEFAULT 0,
  views INT DEFAULT 0,
  sold BOOLEAN DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_seller ON items(seller_id);
CREATE INDEX IF NOT EXISTS idx_items_search ON items
  USING GIN(to_tsvector('english',
    coalesce(title,'') || ' ' || coalesce(brand,'') || ' ' ||
    coalesce(description,'') || ' ' || coalesce(subcategory,'')
  ));

-- ── Swipes ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS swipes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  action TEXT NOT NULL,
  timestamp BIGINT NOT NULL,
  UNIQUE(user_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_swipes_user ON swipes(user_id);
CREATE INDEX IF NOT EXISTS idx_swipes_item ON swipes(item_id);

-- ── Offers ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  amount FLOAT NOT NULL,
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  created_at BIGINT NOT NULL
);
ALTER TABLE offers ADD COLUMN IF NOT EXISTS counter_amount FLOAT;
CREATE INDEX IF NOT EXISTS idx_offers_seller ON offers(seller_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_offers_buyer_item ON offers(buyer_id, item_id) WHERE status NOT IN ('declined');

-- ── Notifications ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  read BOOLEAN DEFAULT FALSE,
  payload TEXT DEFAULT '{}',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifs_user ON notifications(user_id);

-- ── Messages ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  receiver_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  text TEXT NOT NULL,
  read BOOLEAN DEFAULT FALSE,
  created_at BIGINT NOT NULL
);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_text TEXT;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_sender TEXT;
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
CREATE INDEX IF NOT EXISTS idx_messages_item ON messages(item_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC);

-- ── Message reactions ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  emoji      TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_reactions_msg ON message_reactions(message_id);

-- ── Orders ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  buyer_id TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  amount FLOAT NOT NULL,
  status TEXT DEFAULT 'pending_payment',
  shipping_address TEXT,
  tracking_number TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_requested_at BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_session_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS resell_listing_id TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS hold_expires_at BIGINT;
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id);
CREATE INDEX IF NOT EXISTS idx_orders_item ON orders(item_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_pending_buyer ON orders(buyer_id) WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_orders_pending_created ON orders(created_at) WHERE status = 'pending_payment';
CREATE INDEX IF NOT EXISTS idx_orders_payment_intent ON orders(stripe_payment_intent_id);

-- ── Recommendation engine ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_taste_profiles_v2 (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  outdoor_score FLOAT DEFAULT 0.5,
  streetwear_score FLOAT DEFAULT 0.5,
  luxury_score FLOAT DEFAULT 0.5,
  minimal_score FLOAT DEFAULT 0.5,
  preppy_score FLOAT DEFAULT 0.5,
  vintage_score FLOAT DEFAULT 0.5,
  tops_score FLOAT DEFAULT 0.5,
  bottoms_score FLOAT DEFAULT 0.5,
  dresses_score FLOAT DEFAULT 0.5,
  outerwear_score FLOAT DEFAULT 0.5,
  shoes_score FLOAT DEFAULT 0.5,
  accessories_score FLOAT DEFAULT 0.5,
  budget_score FLOAT DEFAULT 0.5,
  midrange_score FLOAT DEFAULT 0.5,
  premium_score FLOAT DEFAULT 0.5,
  luxury_tier_score FLOAT DEFAULT 0.5,
  mint_condition_score FLOAT DEFAULT 0.5,
  excellent_condition_score FLOAT DEFAULT 0.5,
  good_condition_score FLOAT DEFAULT 0.5,
  fair_condition_score FLOAT DEFAULT 0.5,
  total_interactions INT DEFAULT 0,
  last_interaction_at BIGINT,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_taste_updated ON user_taste_profiles_v2(updated_at DESC);

CREATE TABLE IF NOT EXISTS item_classifications (
  item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  seller_id TEXT NOT NULL,
  primary_style TEXT NOT NULL,
  category TEXT NOT NULL,
  price_tier TEXT NOT NULL,
  condition TEXT NOT NULL,
  outdoor_confidence FLOAT DEFAULT 0,
  streetwear_confidence FLOAT DEFAULT 0,
  luxury_confidence FLOAT DEFAULT 0,
  minimal_confidence FLOAT DEFAULT 0,
  preppy_confidence FLOAT DEFAULT 0,
  vintage_confidence FLOAT DEFAULT 0,
  brand_tier_score FLOAT DEFAULT 0.5,
  trend_score FLOAT DEFAULT 0.5,
  classified_at BIGINT NOT NULL,
  ai_assisted BOOLEAN DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_class_seller ON item_classifications(seller_id);
CREATE INDEX IF NOT EXISTS idx_class_style ON item_classifications(primary_style);

CREATE TABLE IF NOT EXISTS user_interactions_v2 (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  action_strength FLOAT NOT NULL,
  time_viewing_ms INT DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_interact_user ON user_interactions_v2(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interact_item ON user_interactions_v2(item_id);

CREATE TABLE IF NOT EXISTS user_similarities (
  user_a_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  similarity_score FLOAT NOT NULL,
  calculated_at BIGINT NOT NULL,
  PRIMARY KEY (user_a_id, user_b_id)
);
CREATE INDEX IF NOT EXISTS idx_sim_a ON user_similarities(user_a_id, similarity_score DESC);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  gender TEXT DEFAULT 'all',
  top_sizes TEXT DEFAULT '[]',
  bottom_sizes TEXT DEFAULT '[]',
  shoe_sizes TEXT DEFAULT '[]',
  styles TEXT DEFAULT '[]',
  categories TEXT DEFAULT '[]',
  budget_tier INT DEFAULT 1,
  updated_at BIGINT NOT NULL
);

-- ── Resell ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS resell_listings (
  id TEXT PRIMARY KEY,
  original_order_id TEXT NOT NULL,
  seller_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  condition TEXT NOT NULL DEFAULT 'good',
  price FLOAT NOT NULL,
  images TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resell_item ON resell_listings(item_id, status);
CREATE INDEX IF NOT EXISTS idx_resell_seller ON resell_listings(seller_user_id);

CREATE TABLE IF NOT EXISTS resell_price_history (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  seller_user_id TEXT NOT NULL,
  price FLOAT NOT NULL,
  condition TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resell_history_item ON resell_price_history(item_id, created_at DESC);

-- ── Stripe webhook idempotency ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS processed_webhook_events (
  event_id TEXT PRIMARY KEY,
  processed_at BIGINT NOT NULL
);
ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done';
CREATE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_users_stripe_account ON users(stripe_account_id);

-- ── Waitlist ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS waitlist_signups (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  referral_code TEXT NOT NULL UNIQUE,
  referred_by   TEXT,
  position      INT  NOT NULL,
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  created_at    BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_waitlist_referral ON waitlist_signups(referral_code);
CREATE INDEX IF NOT EXISTS idx_waitlist_referred_by ON waitlist_signups(referred_by);
CREATE SEQUENCE IF NOT EXISTS waitlist_join_seq;
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS join_order BIGINT NOT NULL DEFAULT nextval('waitlist_join_seq');
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS invited BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS invited_at BIGINT;
CREATE INDEX IF NOT EXISTS idx_waitlist_invited ON waitlist_signups(invited, join_order);

-- ── Coin flip ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS coin_flip_offers (
  id                        TEXT PRIMARY KEY,
  buyer_id                  TEXT NOT NULL,
  seller_id                 TEXT NOT NULL,
  item_id                   TEXT NOT NULL,
  item_price                NUMERIC(10,2) NOT NULL,
  win_amount                NUMERIC(10,2) NOT NULL,
  loss_amount               NUMERIC(10,2) NOT NULL,
  status                    TEXT NOT NULL DEFAULT 'pending',
  flip_result               TEXT,
  stripe_payment_intent_id  TEXT,
  created_at                BIGINT NOT NULL,
  updated_at                BIGINT NOT NULL,
  expires_at                BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_coin_flip_buyer  ON coin_flip_offers(buyer_id);
CREATE INDEX IF NOT EXISTS idx_coin_flip_seller ON coin_flip_offers(seller_id);
CREATE INDEX IF NOT EXISTS idx_coin_flip_item   ON coin_flip_offers(item_id);

-- ── Collections ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS collections (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  emoji      TEXT NOT NULL DEFAULT '📁',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS collection_items (
  collection_id TEXT NOT NULL,
  item_id       TEXT NOT NULL,
  added_at      BIGINT NOT NULL,
  PRIMARY KEY (collection_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_items_collection ON collection_items(collection_id, added_at DESC);
CREATE INDEX IF NOT EXISTS idx_collection_items_item ON collection_items(item_id);

-- ── Ratings ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ratings (
  order_id  TEXT PRIMARY KEY,
  buyer_id  TEXT NOT NULL,
  seller_id TEXT NOT NULL,
  stars     INT NOT NULL CHECK (stars >= 1 AND stars <= 5),
  comment   TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ratings_seller ON ratings(seller_id);
CREATE INDEX IF NOT EXISTS idx_ratings_buyer  ON ratings(buyer_id);

-- ── Daily Drop cache ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS daily_drops (
  user_id     TEXT NOT NULL,
  day         DATE NOT NULL,
  payload     JSONB NOT NULL,
  generations INT NOT NULL DEFAULT 1,
  created_at  BIGINT NOT NULL,
  PRIMARY KEY (user_id, day)
);
