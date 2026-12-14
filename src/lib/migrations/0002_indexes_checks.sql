-- 0002_indexes_checks.sql
-- Missing indexes for common query patterns, plus CHECK constraints
-- for status columns (NOT VALID = enforce on new writes only, no full scan).
-- Every statement is idempotent.

-- ── Missing indexes ─────────────────────────────────────────────────────────

-- orders: getOrdersByStatus, completeExpiredDeliveredOrders
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_delivered_at ON orders(delivered_at)
  WHERE status = 'delivered';

-- coin_flip_offers: status filters, monthly count
CREATE INDEX IF NOT EXISTS idx_coin_flip_status ON coin_flip_offers(status);
CREATE INDEX IF NOT EXISTS idx_coin_flip_monthly ON coin_flip_offers(buyer_id, created_at)
  WHERE status NOT IN ('declined', 'expired', 'cancelled', 'payment_failed');

-- notifications: unread count, feed pagination
CREATE INDEX IF NOT EXISTS idx_notifs_user_read ON notifications(user_id, read)
  WHERE read = false;
CREATE INDEX IF NOT EXISTS idx_notifs_user_created ON notifications(user_id, created_at DESC);

-- messages: conversation listing
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(item_id, created_at DESC);

-- ── CHECK constraints (NOT VALID: new rows only, no table scan) ─────────────

ALTER TABLE orders DROP CONSTRAINT IF EXISTS chk_orders_status;
ALTER TABLE orders ADD CONSTRAINT chk_orders_status CHECK (
  status IN ('pending_payment','processing','shipped','delivered',
             'completed','refund_requested','refunded','cancelled')
) NOT VALID;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS chk_orders_amount;
ALTER TABLE orders ADD CONSTRAINT chk_orders_amount CHECK (amount > 0) NOT VALID;

ALTER TABLE offers DROP CONSTRAINT IF EXISTS chk_offers_status;
ALTER TABLE offers ADD CONSTRAINT chk_offers_status CHECK (
  status IN ('pending','accepted','declined','countered')
) NOT VALID;

ALTER TABLE coin_flip_offers DROP CONSTRAINT IF EXISTS chk_coin_flip_status;
ALTER TABLE coin_flip_offers ADD CONSTRAINT chk_coin_flip_status CHECK (
  status IN ('pending','accepted','declined','cancelled',
             'expired','flipped','completed','payment_failed')
) NOT VALID;

ALTER TABLE coin_flip_offers DROP CONSTRAINT IF EXISTS chk_coin_flip_prices;
ALTER TABLE coin_flip_offers ADD CONSTRAINT chk_coin_flip_prices CHECK (
  item_price > 0 AND win_amount > 0 AND loss_amount > 0
) NOT VALID;

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_account_status;
ALTER TABLE users ADD CONSTRAINT chk_users_account_status CHECK (
  account_status IN ('active','suspended_pending_review')
) NOT VALID;

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_payment_strikes;
ALTER TABLE users ADD CONSTRAINT chk_users_payment_strikes CHECK (
  payment_strikes >= 0
) NOT VALID;

ALTER TABLE items DROP CONSTRAINT IF EXISTS chk_items_condition;
ALTER TABLE items ADD CONSTRAINT chk_items_condition CHECK (
  condition IN ('new','like_new','good','fair')
) NOT VALID;

ALTER TABLE items DROP CONSTRAINT IF EXISTS chk_items_price;
ALTER TABLE items ADD CONSTRAINT chk_items_price CHECK (price > 0) NOT VALID;

ALTER TABLE resell_listings DROP CONSTRAINT IF EXISTS chk_resell_status;
ALTER TABLE resell_listings ADD CONSTRAINT chk_resell_status CHECK (
  status IN ('active','sold','expired','held')
) NOT VALID;

ALTER TABLE resell_listings DROP CONSTRAINT IF EXISTS chk_resell_condition;
ALTER TABLE resell_listings ADD CONSTRAINT chk_resell_condition CHECK (
  condition IN ('new','like_new','good','fair')
) NOT VALID;

ALTER TABLE resell_listings DROP CONSTRAINT IF EXISTS chk_resell_price;
ALTER TABLE resell_listings ADD CONSTRAINT chk_resell_price CHECK (price > 0) NOT VALID;
