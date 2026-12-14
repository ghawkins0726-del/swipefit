/**
 * Database layer — Neon serverless Postgres.
 * Works in Vercel serverless functions and local dev (after `vercel env pull`).
 */
import { env } from '@/lib/env';
import { priceRangeFor, escapeLike } from '@/lib/validate';
import { randomUUID } from 'crypto';
import { neon, NeonQueryFunction } from '@neondatabase/serverless';
import { Item, SwipeRecord, UserProfile } from './types';
import { Offer, Notification, Message, Order, ConversationPreview, TasteProfile, ItemClassification, PriceTier, ResellListing, ResellPriceHistory } from './db-types';
import { rowToUserProfile } from './db-mappers';

export interface UserPref {
  userId: string;
  gender: string;
  topSizes: string[];
  bottomSizes: string[];
  shoeSizes: string[];
  styles: string[];
  categories: string[];
  budgetTier: number;
  updatedAt: number;
}

let _sql: NeonQueryFunction<false, false> | null = null;

export function sql(): NeonQueryFunction<false, false> {
  if (_sql) return _sql;
  _sql = neon(env.dbUrl);
  return _sql;
}

// ─── Schema ──────────────────────────────────────────────────────────────────
// Module-level guard: DDL runs only once per serverless instance lifetime.
// Fired automatically at module load so every route that imports from db.ts
// gets the schema guaranteed without needing per-route initDb() calls.
let _schemaInitialized: Promise<void> | null = null;

export async function initDb(): Promise<void> {
  if (_schemaInitialized) return _schemaInitialized;
  _schemaInitialized = _runInitDb().catch(err => {
    _schemaInitialized = null; // allow retry on next call
    throw err;
  });
  return _schemaInitialized;
}

// Auto-fire on module load — runs once per cold start, cached thereafter.
// Catch here so a transient DB failure doesn't crash the process; per-route
// initDb() calls retry, since the catch inside initDb resets the cache.
initDb().catch(err => {
  console.error('[db] Schema init failed on cold start, will retry:', err);
});

async function _runInitDb(): Promise<void> {
  const db = sql();
  await db`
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
    )
  `;
  // Migration: add columns to existing tables
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT FALSE`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_until BIGINT`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_account_id TEXT`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_account_ready BOOLEAN DEFAULT FALSE`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_private BOOLEAN DEFAULT FALSE`;
  await db`
    CREATE TABLE IF NOT EXISTS follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (follower_id, following_id)
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_follows_follower ON follows(follower_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id)`;
  await db`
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
    )
  `;
  await db`
    CREATE TABLE IF NOT EXISTS swipes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      action TEXT NOT NULL,
      timestamp BIGINT NOT NULL,
      UNIQUE(user_id, item_id)
    )
  `;
  await db`
    CREATE TABLE IF NOT EXISTS offers (
      id TEXT PRIMARY KEY,
      buyer_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      amount FLOAT NOT NULL,
      message TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      created_at BIGINT NOT NULL
    )
  `;
  await db`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      read BOOLEAN DEFAULT FALSE,
      payload TEXT DEFAULT '{}',
      created_at BIGINT NOT NULL
    )
  `;
  // Live column migrations — safe to run repeatedly
  await db`ALTER TABLE offers ADD COLUMN IF NOT EXISTS counter_amount FLOAT`;

  // Indexes (IF NOT EXISTS handled via CREATE INDEX … IF NOT EXISTS)
  await db`CREATE INDEX IF NOT EXISTS idx_swipes_user ON swipes(user_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_swipes_item ON swipes(item_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_items_category ON items(category)`;
  await db`CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC)`;
  await db`CREATE INDEX IF NOT EXISTS idx_items_seller ON items(seller_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_offers_seller ON offers(seller_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_notifs_user ON notifications(user_id)`;
  await db`
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      receiver_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      text TEXT NOT NULL,
      read BOOLEAN DEFAULT FALSE,
      created_at BIGINT NOT NULL
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_messages_item ON messages(item_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at DESC)`;
  // Migrations — idempotent
  await db`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT`;
  await db`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_text TEXT`;
  await db`ALTER TABLE messages ADD COLUMN IF NOT EXISTS reply_to_sender TEXT`;
  await db`
    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL,
      user_id    TEXT NOT NULL,
      emoji      TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_reactions_msg ON message_reactions(message_id)`;
  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_item ON orders(item_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)`;
  // Refund / payout-delay lifecycle (S-R12)
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivered_at BIGINT`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_requested_at BIGINT`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reason TEXT`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at BIGINT`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT`;
  // Reservation limits + stale-order sweeper (S-R09)
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_session_id TEXT`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS resell_listing_id TEXT`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_pending_buyer ON orders(buyer_id) WHERE status = 'pending_payment'`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_pending_created ON orders(created_at) WHERE status = 'pending_payment'`;

  // ── Recommendation engine tables ──────────────────────────────────────────
  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_taste_updated ON user_taste_profiles_v2(updated_at DESC)`;

  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_class_seller ON item_classifications(seller_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_class_style ON item_classifications(primary_style)`;

  await db`
    CREATE TABLE IF NOT EXISTS user_interactions_v2 (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      action_strength FLOAT NOT NULL,
      time_viewing_ms INT DEFAULT 0,
      created_at BIGINT NOT NULL
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_interact_user ON user_interactions_v2(user_id, created_at DESC)`;
  await db`CREATE INDEX IF NOT EXISTS idx_interact_item ON user_interactions_v2(item_id)`;

  await db`
    CREATE TABLE IF NOT EXISTS user_similarities (
      user_a_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      similarity_score FLOAT NOT NULL,
      calculated_at BIGINT NOT NULL,
      PRIMARY KEY (user_a_id, user_b_id)
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_sim_a ON user_similarities(user_a_id, similarity_score DESC)`;

  await db`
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
    )
  `;

  // Prevent duplicate offers from same buyer on same item
  await db`CREATE UNIQUE INDEX IF NOT EXISTS idx_offers_buyer_item ON offers(buyer_id, item_id) WHERE status NOT IN ('declined')`;

  // GIN index for full-text search on items (used by searchItems)
  await db`
    CREATE INDEX IF NOT EXISTS idx_items_search ON items
    USING GIN(to_tsvector('english',
      coalesce(title,'') || ' ' || coalesce(brand,'') || ' ' ||
      coalesce(description,'') || ' ' || coalesce(subcategory,'')
    ))
  `;

  // ── Resell tables ─────────────────────────────────────────────────────────
  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_resell_item ON resell_listings(item_id, status)`;
  await db`CREATE INDEX IF NOT EXISTS idx_resell_seller ON resell_listings(seller_user_id)`;
  // S-15: one live resell listing per order. Best-effort: legacy duplicate rows would make
  // CREATE fail, and schema init must not take the whole app down with it.
  try {
    await db`CREATE UNIQUE INDEX IF NOT EXISTS idx_resell_one_live_per_order
      ON resell_listings(original_order_id) WHERE status IN ('active', 'held', 'sold')`;
  } catch (err) {
    console.error('[initDb] could not create idx_resell_one_live_per_order (duplicate legacy rows?):', err);
  }

  await db`
    CREATE TABLE IF NOT EXISTS resell_price_history (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
      order_id TEXT NOT NULL,
      seller_user_id TEXT NOT NULL,
      price FLOAT NOT NULL,
      condition TEXT NOT NULL,
      created_at BIGINT NOT NULL
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_resell_history_item ON resell_price_history(item_id, created_at DESC)`;

  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS reseller_reputation FLOAT DEFAULT 0`;
  await db`ALTER TABLE orders ADD COLUMN IF NOT EXISTS hold_expires_at BIGINT`;

  // Stripe webhook idempotency — store processed event IDs to prevent replay
  await db`
    CREATE TABLE IF NOT EXISTS processed_webhook_events (
      event_id TEXT PRIMARY KEY,
      processed_at BIGINT NOT NULL
    )
  `;
  // S-R11: claim states. 'processing' = a handler is (or was) running; 'done' = finished.
  // Rows that predate this column were fully processed, hence DEFAULT 'done'.
  await db`ALTER TABLE processed_webhook_events ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'done'`;
  // Lookups the webhook does on every event (S-R11)
  await db`CREATE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_users_stripe_account ON users(stripe_account_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_orders_payment_intent ON orders(stripe_payment_intent_id)`;
  // Auto-purge events older than 30 days (Stripe's max retry window)
  await db`DELETE FROM processed_webhook_events WHERE processed_at < ${Date.now() - 30 * 24 * 3600 * 1000}`;

  // ── Pre-launch waitlist ──────────────────────────────────────────────────
  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_waitlist_referral ON waitlist_signups(referral_code)`;
  await db`CREATE INDEX IF NOT EXISTS idx_waitlist_referred_by ON waitlist_signups(referred_by)`;
  // Monotonic join order assigned atomically by a sequence — the source of truth
  // for waitlist position. (COUNT(*)+1 races under concurrent signups and hands
  // out duplicate positions; a sequence never does.)
  await db`CREATE SEQUENCE IF NOT EXISTS waitlist_join_seq`;
  await db`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS join_order BIGINT NOT NULL DEFAULT nextval('waitlist_join_seq')`;
  // Launch gating: which signups have been sent a Clerk sign-up invitation.
  await db`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS invited BOOLEAN NOT NULL DEFAULT FALSE`;
  await db`ALTER TABLE waitlist_signups ADD COLUMN IF NOT EXISTS invited_at BIGINT`;
  await db`CREATE INDEX IF NOT EXISTS idx_waitlist_invited ON waitlist_signups(invited, join_order)`;

  // ── Coin flip ────────────────────────────────────────────────────────────
  await db`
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
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_coin_flip_buyer  ON coin_flip_offers(buyer_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_coin_flip_seller ON coin_flip_offers(seller_id)`;
  await db`CREATE INDEX IF NOT EXISTS idx_coin_flip_item   ON coin_flip_offers(item_id)`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_strikes INT NOT NULL DEFAULT 0`;
  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status  TEXT NOT NULL DEFAULT 'active'`;

  // ── Collections (boards) ─────────────────────────────────────────────────
  await db`
    CREATE TABLE IF NOT EXISTS collections (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL,
      name       TEXT NOT NULL,
      emoji      TEXT NOT NULL DEFAULT '📁',
      created_at BIGINT NOT NULL
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_collections_user ON collections(user_id, created_at DESC)`;
  await db`
    CREATE TABLE IF NOT EXISTS collection_items (
      collection_id TEXT NOT NULL,
      item_id       TEXT NOT NULL,
      added_at      BIGINT NOT NULL,
      PRIMARY KEY (collection_id, item_id)
    )
  `;
  await db`CREATE INDEX IF NOT EXISTS idx_collection_items_collection ON collection_items(collection_id, added_at DESC)`;
  await db`CREATE INDEX IF NOT EXISTS idx_collection_items_item       ON collection_items(item_id)`;

  await db`ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_sizes TEXT`;

  // ── Daily Drop cache (S-R04): one Claude result per user per UTC day ─────
  await db`
    CREATE TABLE IF NOT EXISTS daily_drops (
      user_id     TEXT NOT NULL,
      day         DATE NOT NULL,
      payload     JSONB NOT NULL,
      generations INT NOT NULL DEFAULT 1,
      created_at  BIGINT NOT NULL,
      PRIMARY KEY (user_id, day)
    )
  `;
}

// ─── Items ────────────────────────────────────────────────────────────────────
export interface SizeFilter { top: string[]; bottom: string[]; shoe: string[] }

export async function getItems(
  limit = 50,
  offset = 0,
  excludeIds: string[] = [],
  sizes: SizeFilter = { top: [], bottom: [], shoe: [] },
): Promise<Item[]> {
  const db = sql();
  const hasExclude = excludeIds.length > 0;
  // Sizes are compared case-insensitively ("m" matches "M").
  const norm = (a: string[]) => a.map(x => x.trim().toLowerCase()).filter(Boolean);
  const top = norm(sizes.top), bottom = norm(sizes.bottom), shoe = norm(sizes.shoe);

  // Per-category size filter (B-02 / Q-02): a size list only constrains the categories it applies to,
  // and unsized / one-size items and accessories always pass. A category with no list is unfiltered.
  const rows = await db`
    SELECT * FROM items
    WHERE NOT sold
      AND (NOT ${hasExclude} OR id != ALL(${excludeIds}))
      AND (
        lower(size) = 'one size'
        OR category IN ('accessories', 'other')
        OR (category IN ('tops', 'dresses', 'outerwear') AND (cardinality(${top}::text[])    = 0 OR lower(size) = ANY(${top}::text[])))
        OR (category = 'bottoms'                         AND (cardinality(${bottom}::text[]) = 0 OR lower(size) = ANY(${bottom}::text[])))
        OR (category = 'shoes'                           AND (cardinality(${shoe}::text[])   = 0 OR lower(size) = ANY(${shoe}::text[])))
        OR category NOT IN ('tops', 'dresses', 'outerwear', 'bottoms', 'shoes', 'accessories', 'other')
      )
    ORDER BY created_at DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
  return rows.map(rowToItem);
}

export async function getItemById(id: string): Promise<Item | null> {
  const db = sql();
  const rows = await db`SELECT * FROM items WHERE id = ${id}`;
  return rows[0] ? rowToItem(rows[0]) : null;
}

/** Items by id (any sold/unsold state). Callers pass at most a few hundred ids. */
export async function getItemsByIds(ids: string[]): Promise<Item[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await sql()`SELECT * FROM items WHERE id = ANY(${unique})`;
  return rows.map(rowToItem);
}

export async function createItem(item: Item): Promise<void> {
  const db = sql();
  // Use explicit column names so adding/removing nullable columns doesn't
  // silently shift positional values and cause a Postgres column-count error.
  await db`
    INSERT INTO items (
      id, seller_id, seller_name, title, description, price,
      images, category, subcategory, styles, colors,
      size, brand, condition, price_range, created_at, likes, views, sold
    ) VALUES (
      ${item.id}, ${item.sellerId}, ${item.sellerName}, ${item.title},
      ${item.description}, ${item.price},
      ${JSON.stringify(item.images)}, ${item.category}, ${item.subcategory},
      ${JSON.stringify(item.styles)}, ${JSON.stringify(item.colors)},
      ${item.size}, ${item.brand}, ${item.condition}, ${item.priceRange},
      ${item.createdAt}, ${item.likes}, ${item.views}, ${item.sold}
    ) ON CONFLICT (id) DO NOTHING
  `;
  await db`UPDATE users SET total_listings = total_listings + 1 WHERE id = ${item.sellerId}`;
}

export async function searchItems(query: string, filters: {
  category?: string; minPrice?: number; maxPrice?: number;
  condition?: string; sort?: string; limit?: number; offset?: number;
} = {}): Promise<Item[]> {
  const db = sql();
  const limit = filters.limit ?? 60;
  const offset = filters.offset ?? 0;
  const cat  = filters.category  ?? null;
  const minP = filters.minPrice  ?? null;
  const maxP = filters.maxPrice  ?? null;
  const cond = filters.condition ?? null;
  const sort = filters.sort ?? '';
  const q = query.trim();

  const rows = q
    ? await db`
        SELECT * FROM items
        WHERE NOT sold
          AND to_tsvector('english',
                coalesce(title,'') || ' ' || coalesce(brand,'') || ' ' ||
                coalesce(description,'') || ' ' || coalesce(subcategory,''))
              @@ plainto_tsquery('english', ${q})
          AND (${cat}::text IS NULL OR category = ${cat})
          AND (${minP}::float8 IS NULL OR price >= ${minP})
          AND (${maxP}::float8 IS NULL OR price <= ${maxP})
          AND (${cond}::text IS NULL OR condition = ${cond})
        ORDER BY
          CASE WHEN ${sort} = 'price_asc'  THEN price END ASC  NULLS LAST,
          CASE WHEN ${sort} = 'price_desc' THEN price END DESC NULLS LAST,
          CASE WHEN ${sort} = 'popular'    THEN likes END DESC NULLS LAST,
          created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `
    : await db`
        SELECT * FROM items
        WHERE NOT sold
          AND (${cat}::text IS NULL OR category = ${cat})
          AND (${minP}::float8 IS NULL OR price >= ${minP})
          AND (${maxP}::float8 IS NULL OR price <= ${maxP})
          AND (${cond}::text IS NULL OR condition = ${cond})
        ORDER BY
          CASE WHEN ${sort} = 'price_asc'  THEN price END ASC  NULLS LAST,
          CASE WHEN ${sort} = 'price_desc' THEN price END DESC NULLS LAST,
          CASE WHEN ${sort} = 'popular'    THEN likes END DESC NULLS LAST,
          created_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;
  return rows.map(rowToItem);
}

export async function getTrendingItems(limit = 20): Promise<Item[]> {
  const db = sql();
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const rows = await db`
    SELECT i.*, COUNT(s.id) as recent_swipes
    FROM items i
    LEFT JOIN swipes s ON i.id = s.item_id AND s.timestamp > ${cutoff}
      AND s.action IN ('like', 'superlike')
    WHERE NOT i.sold
    GROUP BY i.id
    ORDER BY recent_swipes DESC, i.likes DESC
    LIMIT ${limit}
  `;
  return rows.map(rowToItem);
}

// ─── Swipes ───────────────────────────────────────────────────────────────────
export async function recordSwipe(swipe: SwipeRecord): Promise<void> {
  const db = sql();

  // Check for an existing swipe so we can correctly adjust the like counter.
  const existing = await db`SELECT action FROM swipes WHERE user_id = ${swipe.userId} AND item_id = ${swipe.itemId} LIMIT 1`;
  const prevAction = (existing[0]?.action as string | undefined) ?? null;

  await db`
    INSERT INTO swipes (id, user_id, item_id, action, timestamp)
    VALUES (${swipe.id}, ${swipe.userId}, ${swipe.itemId}, ${swipe.action}, ${swipe.timestamp})
    ON CONFLICT (user_id, item_id) DO UPDATE SET action = ${swipe.action}, timestamp = ${swipe.timestamp}
  `;

  const wasLike = prevAction === 'like' || prevAction === 'superlike';
  const isLike  = swipe.action === 'like' || swipe.action === 'superlike';

  if (!wasLike && isLike) {
    // Brand-new like — increment item likes + seller total_likes
    await db`UPDATE items SET likes = likes + 1 WHERE id = ${swipe.itemId}`;
    await db`UPDATE users SET total_likes = total_likes + 1 WHERE id = (SELECT seller_id FROM items WHERE id = ${swipe.itemId})`;
  } else if (wasLike && !isLike) {
    // Changed from like → dislike — decrement (floor at 0)
    await db`UPDATE items SET likes = GREATEST(0, likes - 1) WHERE id = ${swipe.itemId}`;
  }
  // Same action repeated: no change to likes counter.

  // Only count views on the first-ever swipe to avoid inflation
  if (!prevAction) {
    await db`UPDATE items SET views = views + 1 WHERE id = ${swipe.itemId}`;
  }
}

export async function getUserSwipes(userId: string): Promise<SwipeRecord[]> {
  const db = sql();
  const rows = await db`SELECT * FROM swipes WHERE user_id = ${userId} ORDER BY timestamp DESC LIMIT 500`;
  return rows.map(r => ({
    id: r.id as string,
    userId: r.user_id as string,
    itemId: r.item_id as string,
    action: r.action as SwipeRecord['action'],
    timestamp: Number(r.timestamp),
  }));
}

export async function getSwipedItemIds(userId: string): Promise<Set<string>> {
  const db = sql();
  const rows = await db`SELECT item_id FROM swipes WHERE user_id = ${userId}`;
  return new Set(rows.map(r => r.item_id as string));
}

// ─── Users ────────────────────────────────────────────────────────────────────
const DEFAULT_USER_NAME = 'Wove User';

// Users already ensured by this server instance (B-04). Bounded so a long-lived
// instance cannot grow it without limit.
const _ensuredUsers = new Set<string>();

/**
 * Make sure a `users` row exists before any handler writes to a table that
 * references it (preferences, taste profile, swipes). One cheap INSERT ... ON
 * CONFLICT DO NOTHING per user per warm instance; memoised afterwards.
 */
export async function ensureUser(userId: string): Promise<void> {
  if (_ensuredUsers.has(userId)) return;
  await initDb();
  const db = sql();
  await db`INSERT INTO users (id, name, avatar, bio, created_at, total_likes, total_listings, is_premium)
    VALUES (${userId}, ${DEFAULT_USER_NAME}, ${`https://api.dicebear.com/7.x/avataaars/svg?seed=${userId}`}, '', ${Date.now()}, 0, 0, false)
    ON CONFLICT (id) DO NOTHING`;
  if (_ensuredUsers.size > 5000) _ensuredUsers.clear();
  _ensuredUsers.add(userId);
}

export async function getOrCreateUser(userId: string, displayName?: string): Promise<UserProfile> {
  await initDb();
  const db = sql();
  const rows = await db`SELECT * FROM users WHERE id = ${userId}`;
  if (rows[0]) {
    // ensureUser creates rows with the placeholder name; adopt the real display name once it is known.
    if (displayName && rows[0].name === DEFAULT_USER_NAME && displayName !== DEFAULT_USER_NAME) {
      await db`UPDATE users SET name = ${displayName} WHERE id = ${userId} AND name = ${DEFAULT_USER_NAME}`;
      return { ...rowToUserProfile(rows[0]), name: displayName };
    }
    return rowToUserProfile(rows[0]);
  }
  const user: UserProfile = {
    id: userId, name: displayName || 'Wove User',
    avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${userId}`,
    bio: '', createdAt: Date.now(), totalLikes: 0, totalListings: 0, isPremium: false,
  };
  await db`INSERT INTO users (id, name, avatar, bio, created_at, total_likes, total_listings, is_premium) VALUES (${user.id}, ${user.name}, ${user.avatar}, ${user.bio}, ${user.createdAt}, 0, 0, false) ON CONFLICT (id) DO NOTHING`;
  return user;
}

export async function setPremium(userId: string, isPremium: boolean, premiumUntil?: number, stripeCustomerId?: string): Promise<void> {
  const db = sql();
  await db`UPDATE users SET is_premium = ${isPremium}, premium_until = ${premiumUntil ?? null}, stripe_customer_id = COALESCE(stripe_customer_id, ${stripeCustomerId ?? null}) WHERE id = ${userId}`;
}

/**
 * Race-safe: stores the customer id only if the user has none yet. Returns the id that
 * ends up on the user (ours, or the one a concurrent request stored first). (S-17)
 */
export async function claimStripeCustomerId(userId: string, customerId: string): Promise<string> {
  const db = sql();
  const rows = await db`
    UPDATE users SET stripe_customer_id = ${customerId}
    WHERE id = ${userId} AND stripe_customer_id IS NULL
    RETURNING stripe_customer_id`;
  if (rows[0]) return rows[0].stripe_customer_id as string;
  const cur = await db`SELECT stripe_customer_id FROM users WHERE id = ${userId}`;
  return (cur[0]?.stripe_customer_id as string | null) ?? customerId;
}

export async function getUserByStripeCustomer(stripeCustomerId: string): Promise<UserProfile | null> {
  const db = sql();
  const rows = await db`SELECT * FROM users WHERE stripe_customer_id = ${stripeCustomerId}`;
  return rows[0] ? rowToUserProfile(rows[0]) : null;
}

/** Set or update a user's Stripe Connect (Express) account id. */
export async function setStripeAccountId(userId: string, accountId: string): Promise<void> {
  const db = sql();
  await db`UPDATE users SET stripe_account_id = ${accountId} WHERE id = ${userId}`;
}

/** Mark a user's connected account as ready (or not) for charges + payouts. */
export async function setStripeAccountReady(userId: string, ready: boolean): Promise<void> {
  const db = sql();
  await db`UPDATE users SET stripe_account_ready = ${ready} WHERE id = ${userId}`;
}

/** Look up a user by their Stripe Connect account id — used by webhook handlers. */
export async function getUserByStripeAccount(stripeAccountId: string): Promise<UserProfile | null> {
  const db = sql();
  const rows = await db`SELECT * FROM users WHERE stripe_account_id = ${stripeAccountId}`;
  return rows[0] ? rowToUserProfile(rows[0]) : null;
}

export async function updateUser(userId: string, data: { name?: string; bio?: string; avatar?: string }): Promise<void> {
  if (!data.name && data.bio === undefined && !data.avatar) return;
  const db = sql();
  const hasName   = data.name   !== undefined;
  const hasBio    = data.bio    !== undefined;
  const hasAvatar = data.avatar !== undefined;
  // Single UPDATE — CASE keeps unchanged columns untouched
  await db`
    UPDATE users SET
      name   = CASE WHEN ${hasName}   THEN ${data.name   ?? ''} ELSE name   END,
      bio    = CASE WHEN ${hasBio}    THEN ${data.bio    ?? ''} ELSE bio    END,
      avatar = CASE WHEN ${hasAvatar} THEN ${data.avatar ?? ''} ELSE avatar END
    WHERE id = ${userId}
  `;
}

// ─── Seller ratings ──────────────────────────────────────────────────────────
let _ratingsSchemaReady: Promise<void> | null = null;
async function ensureRatingsSchema(): Promise<void> {
  if (_ratingsSchemaReady) return _ratingsSchemaReady;
  _ratingsSchemaReady = (async () => {
    const db = sql();
    await db`
      CREATE TABLE IF NOT EXISTS ratings (
        order_id TEXT PRIMARY KEY,
        buyer_id TEXT NOT NULL,
        seller_id TEXT NOT NULL,
        stars INT NOT NULL CHECK (stars >= 1 AND stars <= 5),
        comment TEXT,
        created_at BIGINT NOT NULL
      )
    `;
    await db`CREATE INDEX IF NOT EXISTS idx_ratings_seller ON ratings(seller_id)`;
    await db`CREATE INDEX IF NOT EXISTS idx_ratings_buyer  ON ratings(buyer_id)`;
  })().catch(err => { _ratingsSchemaReady = null; throw err; });
  return _ratingsSchemaReady;
}

/** Create or update a rating for an order. Returns the saved row. */
export async function createOrUpdateRating(
  orderId: string, buyerId: string, sellerId: string, stars: number, comment?: string,
): Promise<void> {
  await ensureRatingsSchema();
  if (stars < 1 || stars > 5) throw new Error('stars must be 1..5');
  const db = sql();
  await db`
    INSERT INTO ratings (order_id, buyer_id, seller_id, stars, comment, created_at)
    VALUES (${orderId}, ${buyerId}, ${sellerId}, ${stars}, ${comment ?? null}, ${Date.now()})
    ON CONFLICT (order_id) DO UPDATE SET
      stars = EXCLUDED.stars,
      comment = EXCLUDED.comment,
      created_at = EXCLUDED.created_at
  `;
}

/** Returns the existing rating for an order, if any. */
export async function getRatingForOrder(orderId: string): Promise<{ stars: number; comment: string | null; createdAt: number } | null> {
  await ensureRatingsSchema();
  const db = sql();
  const rows = await db`SELECT stars, comment, created_at FROM ratings WHERE order_id = ${orderId}`;
  if (!rows[0]) return null;
  return {
    stars: rows[0].stars as number,
    comment: (rows[0].comment as string | null) ?? null,
    createdAt: Number(rows[0].created_at),
  };
}

/**
 * Algorithmic average rating for a seller.
 *
 * average = SUM(stars) / COUNT(*)        — simple arithmetic mean
 * count   = number of distinct rated orders
 *
 * Returns { average: 0, count: 0 } for new sellers with no ratings yet.
 */
export async function getSellerRating(sellerId: string): Promise<{ average: number; count: number }> {
  await ensureRatingsSchema();
  const db = sql();
  const rows = await db`
    SELECT COUNT(*)::int AS c, COALESCE(AVG(stars), 0)::float AS avg
    FROM ratings
    WHERE seller_id = ${sellerId}
  `;
  const r = rows[0];
  return {
    average: r ? Number(r.avg) : 0,
    count:   r ? Number(r.c)   : 0,
  };
}

// ─── Social graph (follows) ──────────────────────────────────────────────────
// Lazy schema bootstrap — runs once per serverless instance.
// CREATE TABLE/INDEX IF NOT EXISTS are no-ops after the first successful call.
let _followsSchemaReady: Promise<void> | null = null;
async function ensureFollowsSchema(): Promise<void> {
  if (_followsSchemaReady) return _followsSchemaReady;
  _followsSchemaReady = (async () => {
    const db = sql();
    await db`
      CREATE TABLE IF NOT EXISTS follows (
        follower_id TEXT NOT NULL,
        following_id TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (follower_id, following_id)
      )
    `;
    await db`CREATE INDEX IF NOT EXISTS idx_follows_follower  ON follows(follower_id)`;
    await db`CREATE INDEX IF NOT EXISTS idx_follows_following ON follows(following_id)`;
  })().catch(err => {
    // If migration fails, reset so the next call retries
    _followsSchemaReady = null;
    throw err;
  });
  return _followsSchemaReady;
}

/** Returns user public profile by id (no auth required — for public profiles). */
export async function getUserById(userId: string): Promise<UserProfile | null> {
  const db = sql();
  const rows = await db`SELECT * FROM users WHERE id = ${userId}`;
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    id: r.id as string,
    name: r.name as string,
    avatar: r.avatar as string,
    bio: r.bio as string,
    createdAt: Number(r.created_at),
    totalLikes: r.total_likes as number,
    totalListings: r.total_listings as number,
    isPremium: false, // Don't leak premium status on public lookups
    isPrivate: Boolean(r.is_private),
  };
}

/** Set a user's profile privacy. Listed items stay public regardless. */
export async function togglePrivacy(userId: string, isPrivate: boolean): Promise<void> {
  await initDb();
  const db = sql();
  await db`UPDATE users SET is_private = ${isPrivate} WHERE id = ${userId}`;
}

/**
 * Can `viewerId` (null = signed out) see the full profile of `ownerId`?
 * True for public profiles, the owner, and followers of private profiles.
 */
export async function canViewFullProfile(viewerId: string | null, ownerId: string, ownerIsPrivate: boolean): Promise<boolean> {
  if (!ownerIsPrivate) return true;
  if (!viewerId) return false;
  if (viewerId === ownerId) return true;
  return isFollowing(viewerId, ownerId);
}

/** Make followerId follow followingId. Idempotent — duplicate follows are silently ignored. */
export async function followUser(followerId: string, followingId: string): Promise<void> {
  if (followerId === followingId) return; // Can't follow yourself
  await ensureFollowsSchema();
  const db = sql();
  await db`INSERT INTO follows (follower_id, following_id, created_at) VALUES (${followerId}, ${followingId}, ${Date.now()}) ON CONFLICT (follower_id, following_id) DO NOTHING`;
}

export async function unfollowUser(followerId: string, followingId: string): Promise<void> {
  await ensureFollowsSchema();
  const db = sql();
  await db`DELETE FROM follows WHERE follower_id = ${followerId} AND following_id = ${followingId}`;
}

export async function isFollowing(followerId: string, followingId: string): Promise<boolean> {
  await ensureFollowsSchema();
  const db = sql();
  const rows = await db`SELECT 1 FROM follows WHERE follower_id = ${followerId} AND following_id = ${followingId} LIMIT 1`;
  return rows.length > 0;
}

/** Counts of followers/following for a user. */
export async function getFollowCounts(userId: string): Promise<{ followers: number; following: number }> {
  await ensureFollowsSchema();
  const db = sql();
  const [f, g] = await Promise.all([
    db`SELECT COUNT(*)::int AS c FROM follows WHERE following_id = ${userId}`,
    db`SELECT COUNT(*)::int AS c FROM follows WHERE follower_id  = ${userId}`,
  ]);
  return {
    followers: (f[0]?.c as number) ?? 0,
    following: (g[0]?.c as number) ?? 0,
  };
}

/** Users that followerId follows. Most recent first. */
export async function getFollowing(userId: string, limit = 100): Promise<(UserProfile & { followedAt: number })[]> {
  await ensureFollowsSchema();
  const db = sql();
  const rows = await db`
    SELECT u.*, f.created_at AS followed_at
    FROM follows f
    JOIN users u ON u.id = f.following_id
    WHERE f.follower_id = ${userId}
    ORDER BY f.created_at DESC
    LIMIT ${limit}
  `;
  return rows.map(r => ({
    id: r.id as string,
    name: r.name as string,
    avatar: r.avatar as string,
    bio: r.bio as string,
    createdAt: Number(r.created_at),
    totalLikes: r.total_likes as number,
    totalListings: r.total_listings as number,
    isPremium: false,
    followedAt: Number(r.followed_at),
  }));
}

/** Users that follow userId. Most recent first. */
export async function getFollowers(userId: string, limit = 100): Promise<(UserProfile & { followedAt: number })[]> {
  await ensureFollowsSchema();
  const db = sql();
  const rows = await db`
    SELECT u.*, f.created_at AS followed_at
    FROM follows f
    JOIN users u ON u.id = f.follower_id
    WHERE f.following_id = ${userId}
    ORDER BY f.created_at DESC
    LIMIT ${limit}
  `;
  return rows.map(r => ({
    id: r.id as string,
    name: r.name as string,
    avatar: r.avatar as string,
    bio: r.bio as string,
    createdAt: Number(r.created_at),
    totalLikes: r.total_likes as number,
    totalListings: r.total_listings as number,
    isPremium: false,
    followedAt: Number(r.followed_at),
  }));
}

/** Find users by name. Case-insensitive prefix-then-substring match. */
export async function searchUsers(query: string, excludeUserId?: string, limit = 30): Promise<UserProfile[]> {
  if (!query.trim()) return [];
  const db = sql();
  const q = query.trim();
  const lq = escapeLike(q.toLowerCase());
  const pattern = `%${lq}%`;
  const rows = excludeUserId
    ? await db`
        SELECT * FROM users
        WHERE LOWER(name) LIKE ${pattern} ESCAPE '\\'
          AND id != ${excludeUserId}
        ORDER BY
          CASE WHEN LOWER(name) LIKE ${lq + '%'} ESCAPE '\\' THEN 0 ELSE 1 END,
          total_listings DESC,
          total_likes DESC
        LIMIT ${limit}
      `
    : await db`
        SELECT * FROM users
        WHERE LOWER(name) LIKE ${pattern} ESCAPE '\\'
        ORDER BY
          CASE WHEN LOWER(name) LIKE ${lq + '%'} ESCAPE '\\' THEN 0 ELSE 1 END,
          total_listings DESC,
          total_likes DESC
        LIMIT ${limit}
      `;
  return rows.map(r => ({
    id: r.id as string,
    name: r.name as string,
    avatar: r.avatar as string,
    bio: r.bio as string,
    createdAt: Number(r.created_at),
    totalLikes: r.total_likes as number,
    totalListings: r.total_listings as number,
    isPremium: false,
  }));
}

export async function getLikedItems(userId: string): Promise<Item[]> {
  const db = sql();
  const rows = await db`
    SELECT i.* FROM items i
    JOIN swipes s ON i.id = s.item_id
    WHERE s.user_id = ${userId} AND s.action IN ('like', 'superlike')
    ORDER BY s.timestamp DESC
    LIMIT 60
  `;
  return rows.map(rowToItem);
}

// ─── Seller ───────────────────────────────────────────────────────────────────
export async function getSellerItems(sellerId: string): Promise<Item[]> {
  const db = sql();
  const rows = await db`SELECT * FROM items WHERE seller_id = ${sellerId} ORDER BY created_at DESC LIMIT 60`;
  return rows.map(rowToItem);
}

export async function getSellerAnalytics(sellerId: string) {
  const items = await getSellerItems(sellerId);
  const totalViews = items.reduce((s, i) => s + i.views, 0);
  const totalLikes = items.reduce((s, i) => s + i.likes, 0);
  const totalSold = items.filter(i => i.sold).length;
  const totalRevenue = items.filter(i => i.sold).reduce((s, i) => s + i.price, 0);
  const activeListings = items.filter(i => !i.sold).length;
  const conversionRate = totalViews > 0 ? ((totalLikes / totalViews) * 100).toFixed(1) : '0';
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const db = sql();
  const swipeRows = items.length > 0 ? await db`
    SELECT
      TO_CHAR(TO_TIMESTAMP(s.timestamp / 1000), 'MM-DD') AS day,
      COUNT(*)::int AS count
    FROM swipes s
    JOIN items i ON i.id = s.item_id
    WHERE i.seller_id = ${sellerId}
      AND s.action IN ('like', 'superlike')
      AND s.timestamp > ${cutoff}
    GROUP BY day
    ORDER BY day ASC
  ` : [];
  const recentSwipes = swipeRows.map(r => ({ day: r.day as string, count: r.count as number }));
  return { items, totalViews, totalLikes, totalSold, totalRevenue, activeListings, recentSwipes, conversionRate };
}

// ─── Offers ───────────────────────────────────────────────────────────────────
export async function createOffer(offer: Offer): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO offers (id, buyer_id, seller_id, item_id, amount, message, status, created_at, counter_amount)
    VALUES (${offer.id}, ${offer.buyerId}, ${offer.sellerId}, ${offer.itemId}, ${offer.amount}, ${offer.message}, ${offer.status}, ${offer.createdAt}, ${offer.counterAmount ?? null})
  `;
  const item = await getItemById(offer.itemId);
  await createNotification({
    id: `notif_${Date.now()}`,
    userId: offer.sellerId,
    type: 'offer',
    title: `New offer on ${item?.title ?? 'your item'}`,
    body: `$${offer.amount} offer${offer.message ? ` — "${offer.message}"` : ''}`,
    payload: JSON.stringify({ offerId: offer.id, itemId: offer.itemId, buyerId: offer.buyerId, amount: offer.amount }),
    createdAt: Date.now(),
  });
}

function rowToOffer(r: Record<string, unknown>): Offer {
  return {
    id: r.id as string,
    buyerId: r.buyer_id as string,
    sellerId: r.seller_id as string,
    itemId: r.item_id as string,
    amount: Number(r.amount),
    counterAmount: r.counter_amount != null ? Number(r.counter_amount) : undefined,
    message: r.message as string,
    status: r.status as Offer['status'],
    createdAt: Number(r.created_at),
  };
}

export async function getOffersByUser(userId: string, role: 'buyer' | 'seller'): Promise<(Offer & { item: Item | null })[]> {
  const db = sql();
  const rows = role === 'buyer'
    ? await db`SELECT * FROM offers WHERE buyer_id  = ${userId} ORDER BY created_at DESC`
    : await db`SELECT * FROM offers WHERE seller_id = ${userId} ORDER BY created_at DESC`;

  // Batch-fetch all referenced items in one query instead of N individual lookups
  const itemIds = [...new Set(rows.map(r => r.item_id as string))];
  const itemRows = itemIds.length > 0
    ? await db`SELECT * FROM items WHERE id = ANY(${itemIds})`
    : [];
  const itemMap = new Map(itemRows.map(r => [r.id as string, rowToItem(r)]));

  return rows.map(r => ({
    ...rowToOffer(r),
    item: itemMap.get(r.item_id as string) ?? null,
  }));
}

export async function getOfferById(offerId: string): Promise<Offer | null> {
  const db = sql();
  const rows = await db`SELECT * FROM offers WHERE id = ${offerId}`;
  return rows[0] ? rowToOffer(rows[0]) : null;
}

/** Moves a live (pending/countered) offer; returns false if it was already resolved. */
export async function updateOfferStatus(
  offerId: string,
  status: 'accepted' | 'declined' | 'countered',
  counterAmount?: number,
): Promise<boolean> {
  const db = sql();
  const rows = status === 'countered' && counterAmount != null
    ? await db`UPDATE offers SET status = ${status}, counter_amount = ${counterAmount}
               WHERE id = ${offerId} AND status IN ('pending', 'countered') RETURNING id`
    : await db`UPDATE offers SET status = ${status}
               WHERE id = ${offerId} AND status IN ('pending', 'countered') RETURNING id`;
  return rows.length > 0;
}

// ─── Notifications ────────────────────────────────────────────────────────────
export async function createNotification(n: Omit<Notification, 'read'>): Promise<void> {
  const db = sql();
  // ON CONFLICT: webhook handlers use deterministic ids, so a re-run must not fail on the primary key.
  await db`INSERT INTO notifications VALUES (${n.id}, ${n.userId}, ${n.type}, ${n.title}, ${n.body}, false, ${n.payload}, ${n.createdAt}) ON CONFLICT (id) DO NOTHING`;
}

export async function getNotifications(userId: string): Promise<Notification[]> {
  const db = sql();
  const rows = await db`SELECT * FROM notifications WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 50`;
  return rows.map(r => ({
    id: r.id as string, userId: r.user_id as string, type: r.type as string,
    title: r.title as string, body: r.body as string, read: r.read as boolean,
    payload: r.payload as string, createdAt: Number(r.created_at),
  }));
}

export async function markAllRead(userId: string): Promise<void> {
  const db = sql();
  await db`UPDATE notifications SET read = true WHERE user_id = ${userId}`;
}

export async function getUnreadCount(userId: string): Promise<number> {
  const db = sql();
  const rows = await db`SELECT COUNT(*) as c FROM notifications WHERE user_id = ${userId} AND NOT read`;
  return Number(rows[0]?.c ?? 0);
}

// ─── Orders ───────────────────────────────────────────────────────────────────
/** Max simultaneous pending_payment orders (open reservations) per buyer (S-R09). */
export const MAX_PENDING_ORDERS_PER_BUYER = 3;

export async function countPendingOrders(buyerId: string): Promise<number> {
  const rows = await sql()`SELECT COUNT(*)::int AS c FROM orders WHERE buyer_id = ${buyerId} AND status = 'pending_payment'`;
  return Number(rows[0]?.c ?? 0);
}

export async function createOrder(order: Order): Promise<void> {
  const db = sql();

  // Mark the item sold and insert the order in a SINGLE data-modifying CTE so
  // the two steps are atomic. (The neon() HTTP driver runs each tagged query as
  // its own stateless request, so a BEGIN/COMMIT pair across separate calls is a
  // no-op - a CTE is the only way to get atomicity in one round trip.)
  // The UPDATE is conditional (NOT sold) and also refuses when the buyer already
  // holds MAX_PENDING_ORDERS_PER_BUYER open reservations (S-R09). The INSERT
  // selects FROM the CTE, so if either guard fails nothing is written.
  const inserted = await db`
    WITH claimed AS (
      UPDATE items SET sold = true
      WHERE id = ${order.itemId} AND NOT sold
        AND (SELECT COUNT(*) FROM orders WHERE buyer_id = ${order.buyerId} AND status = 'pending_payment') < ${MAX_PENDING_ORDERS_PER_BUYER}
      RETURNING id
    )
    INSERT INTO orders (id, buyer_id, seller_id, item_id, amount, status, shipping_address, tracking_number, created_at, updated_at)
    SELECT ${order.id}, ${order.buyerId}, ${order.sellerId}, ${order.itemId}, ${order.amount}, ${order.status}, ${order.shippingAddress ?? null}, ${order.trackingNumber ?? null}, ${order.createdAt}, ${order.updatedAt}
    FROM claimed
    RETURNING id
  `;
  if (inserted.length === 0) {
    // Zero rows: either the item was taken or the buyer is at the cap. Tell them apart.
    if (await countPendingOrders(order.buyerId) >= MAX_PENDING_ORDERS_PER_BUYER) {
      throw new Error('TOO_MANY_PENDING_ORDERS');
    }
    throw new Error('ITEM_ALREADY_SOLD');
  }
}

/**
 * Create an order for a resell listing. Unlike createOrder, this does NOT touch
 * items.sold — a resold item's original row is already sold=true. The race guard
 * is on the resell listing itself: the CTE claims it (active → sold) and only
 * inserts the order if the claim succeeded. Concurrent buyers → one wins, the
 * loser gets RESELL_ALREADY_SOLD. The listing is released back to 'active' if the
 * checkout is later abandoned (see cancelResellOrderAndReleaseListing).
 */
export async function createResellOrder(order: Order, resellListingId: string): Promise<void> {
  const db = sql();
  const inserted = await db`
    WITH claimed AS (
      UPDATE resell_listings SET status = 'sold', updated_at = ${Date.now()}
      WHERE id = ${resellListingId} AND status = 'active'
        AND (SELECT COUNT(*) FROM orders WHERE buyer_id = ${order.buyerId} AND status = 'pending_payment') < ${MAX_PENDING_ORDERS_PER_BUYER}
      RETURNING id
    )
    INSERT INTO orders (id, buyer_id, seller_id, item_id, amount, status, shipping_address, tracking_number, created_at, updated_at, resell_listing_id)
    SELECT ${order.id}, ${order.buyerId}, ${order.sellerId}, ${order.itemId}, ${order.amount}, ${order.status}, ${order.shippingAddress ?? null}, ${order.trackingNumber ?? null}, ${order.createdAt}, ${order.updatedAt}, ${resellListingId}
    FROM claimed
    RETURNING id
  `;
  if (inserted.length === 0) {
    if (await countPendingOrders(order.buyerId) >= MAX_PENDING_ORDERS_PER_BUYER) {
      throw new Error('TOO_MANY_PENDING_ORDERS');
    }
    throw new Error('RESELL_ALREADY_SOLD');
  }
}

/**
 * Roll back a still-unpaid item order: if the order is still pending_payment,
 * cancel it and release the item back to the pool. No-op if the order already
 * advanced (e.g. payment landed), so a late expiry event can't un-sell a paid
 * item. Atomic via CTE for the same HTTP-driver reason as createOrder.
 */
export async function cancelOrderAndReleaseItem(orderId: string): Promise<void> {
  const db = sql();
  await db`
    WITH cancelled AS (
      UPDATE orders SET status = 'cancelled', updated_at = ${Date.now()}
      WHERE id = ${orderId} AND status = 'pending_payment'
      RETURNING item_id
    )
    UPDATE items SET sold = false
    WHERE id IN (SELECT item_id FROM cancelled)
  `;
}

/**
 * Roll back a still-unpaid resell order: if the order is still pending_payment,
 * cancel it and put the resell listing back to 'active'. No-op once the order
 * has advanced.
 */
export async function cancelResellOrderAndReleaseListing(orderId: string, resellListingId: string): Promise<void> {
  const db = sql();
  await db`
    WITH cancelled AS (
      UPDATE orders SET status = 'cancelled', updated_at = ${Date.now()}
      WHERE id = ${orderId} AND status = 'pending_payment'
      RETURNING id
    )
    UPDATE resell_listings SET status = 'active', updated_at = ${Date.now()}
    WHERE id = ${resellListingId} AND EXISTS (SELECT 1 FROM cancelled)
  `;
}

/** Record the Stripe Checkout session on the order so it can be expired on cancel/sweep (S-R09). */
export async function setOrderStripeSession(orderId: string, sessionId: string): Promise<void> {
  await sql()`UPDATE orders SET stripe_session_id = ${sessionId} WHERE id = ${orderId}`;
}

/**
 * Cancel a still-unpaid order of either kind and release what it reserved
 * (items.sold for a normal order, the resell listing for a resell order).
 * Conditional on pending_payment, so it is a no-op once payment has landed.
 * Returns true when this call did the cancelling. Single CTE statement (no transactions on HTTP driver).
 */
export async function cancelPendingOrder(orderId: string): Promise<boolean> {
  const now = Date.now();
  const rows = await sql()`
    WITH cancelled AS (
      UPDATE orders SET status = 'cancelled', updated_at = ${now}
      WHERE id = ${orderId} AND status = 'pending_payment'
      RETURNING id, item_id, resell_listing_id
    ),
    rel_items AS (
      UPDATE items SET sold = false
      WHERE id IN (SELECT item_id FROM cancelled WHERE resell_listing_id IS NULL)
      RETURNING id
    ),
    rel_listings AS (
      UPDATE resell_listings SET status = 'active', updated_at = ${now}
      WHERE id IN (SELECT resell_listing_id FROM cancelled WHERE resell_listing_id IS NOT NULL)
      RETURNING id
    )
    SELECT id FROM cancelled
  `;
  return rows.length > 0;
}

/** pending_payment orders created before the cutoff (S-R09 sweeper). */
export async function getStalePendingOrders(olderThanMs: number, limit = 100): Promise<{ id: string; stripeSessionId: string | null }[]> {
  const rows = await sql()`
    SELECT id, stripe_session_id FROM orders
    WHERE status = 'pending_payment' AND created_at < ${Date.now() - olderThanMs}
    ORDER BY created_at ASC LIMIT ${limit}`;
  return rows.map(r => ({ id: r.id as string, stripeSessionId: (r.stripe_session_id as string | null) ?? null }));
}

export async function getOrdersByUser(userId: string, role: 'buyer' | 'seller'): Promise<(Order & { item: Item | null })[]> {
  const db = sql();
  const rows = role === 'buyer'
    ? await db`SELECT * FROM orders WHERE buyer_id  = ${userId} ORDER BY created_at DESC`
    : await db`SELECT * FROM orders WHERE seller_id = ${userId} ORDER BY created_at DESC`;

  // Batch-fetch all referenced items in one query instead of N individual lookups
  const itemIds = [...new Set(rows.map(r => r.item_id as string))];
  const itemRows = itemIds.length > 0
    ? await db`SELECT * FROM items WHERE id = ANY(${itemIds})`
    : [];
  const itemMap = new Map(itemRows.map(r => [r.id as string, rowToItem(r)]));

  return rows.map(r => ({
    ...rowToOrder(r),
    item: itemMap.get(r.item_id as string) ?? null,
  }));
}

export async function getOrderById(orderId: string): Promise<Order | null> {
  const db = sql();
  const rows = await db`SELECT * FROM orders WHERE id = ${orderId}`;
  return rows[0] ? rowToOrder(rows[0]) : null;
}

/**
 * SERVER-INTERNAL ONLY (Stripe webhook). Writes any status unconditionally, so
 * it must never be reachable from a client-supplied value. Client-driven
 * transitions go through markOrderShipped / markOrderDelivered below. (S-R01)
 */
export async function updateOrderStatus(orderId: string, status: Order['status']): Promise<void> {
  const db = sql();
  await db`UPDATE orders SET status = ${status}, updated_at = ${Date.now()} WHERE id = ${orderId}`;
}

/**
 * Webhook: pending_payment -> processing, conditional in SQL. Returns false when the order
 * was not awaiting payment (already paid, or cancelled/released while the buyer paid late).
 */
export async function markOrderPaid(orderId: string): Promise<boolean> {
  const rows = await sql()`
    UPDATE orders SET status = 'processing', updated_at = ${Date.now()}
    WHERE id = ${orderId} AND status = 'pending_payment'
    RETURNING id`;
  return rows.length > 0;
}

export async function getOrderByPaymentIntent(paymentIntentId: string): Promise<Order | null> {
  const rows = await sql()`SELECT * FROM orders WHERE stripe_payment_intent_id = ${paymentIntentId} LIMIT 1`;
  return rows[0] ? rowToOrder(rows[0]) : null;
}

/** Webhook: remember the PaymentIntent so the order can be refunded later. */
export async function setOrderPaymentIntent(orderId: string, paymentIntentId: string): Promise<void> {
  await sql()`UPDATE orders SET stripe_payment_intent_id = ${paymentIntentId}, updated_at = ${Date.now()} WHERE id = ${orderId}`;
}

/** Buyer: delivered -> refund_requested, only inside the refund window. Conditional in SQL. */
export async function requestOrderRefund(orderId: string, buyerId: string, reason: string, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const rows = await sql()`
    UPDATE orders SET status = 'refund_requested', refund_requested_at = ${now}, refund_reason = ${reason}, updated_at = ${now}
    WHERE id = ${orderId} AND buyer_id = ${buyerId} AND status = 'delivered'
      AND delivered_at IS NOT NULL AND delivered_at > ${now - windowMs}
    RETURNING id`;
  return rows.length > 0;
}

/** Cron: delivered orders whose refund window has passed -> completed. Returns how many. */
export async function completeExpiredDeliveredOrders(windowMs: number): Promise<number> {
  const now = Date.now();
  const rows = await sql()`
    UPDATE orders SET status = 'completed', updated_at = ${now}
    WHERE status = 'delivered' AND delivered_at IS NOT NULL AND delivered_at <= ${now - windowMs}
    RETURNING id`;
  return rows.length;
}

/** Admin: refund_requested -> completed (request denied). Conditional in SQL. */
export async function denyOrderRefund(orderId: string): Promise<boolean> {
  const rows = await sql()`
    UPDATE orders SET status = 'completed', updated_at = ${Date.now()}
    WHERE id = ${orderId} AND status = 'refund_requested' RETURNING id`;
  return rows.length > 0;
}

/** Admin: mark refunded from a refundable state. Conditional in SQL. */
export async function markOrderRefunded(orderId: string): Promise<boolean> {
  const now = Date.now();
  const rows = await sql()`
    UPDATE orders SET status = 'refunded', refunded_at = ${now}, updated_at = ${now}
    WHERE id = ${orderId} AND status IN ('processing', 'shipped', 'delivered', 'refund_requested')
    RETURNING id`;
  return rows.length > 0;
}

/** Put a refunded item back in the feed unless another live order holds it. */
export async function relistItemAfterRefund(itemId: string): Promise<void> {
  await sql()`
    UPDATE items SET sold = false
    WHERE id = ${itemId}
      AND NOT EXISTS (
        SELECT 1 FROM orders WHERE item_id = ${itemId}
          AND status IN ('pending_payment', 'processing', 'shipped', 'delivered', 'completed', 'refund_requested')
      )`;
}

export async function getOrdersByStatus(status: Order['status'], limit = 100): Promise<Order[]> {
  const rows = await sql()`SELECT * FROM orders WHERE status = ${status} ORDER BY updated_at ASC LIMIT ${limit}`;
  return rows.map(rowToOrder);
}

export async function updateOrderShippingAddress(orderId: string, address: string): Promise<void> {
  const db = sql();
  await db`UPDATE orders SET shipping_address = ${address}, updated_at = ${Date.now()} WHERE id = ${orderId}`;
}

/** Seller-only: processing|shipped -> shipped with a tracking number. Conditional in SQL. */
export async function markOrderShipped(orderId: string, sellerId: string, tracking: string): Promise<boolean> {
  const rows = await sql()`
    UPDATE orders SET tracking_number = ${tracking}, status = 'shipped', updated_at = ${Date.now()}
    WHERE id = ${orderId} AND seller_id = ${sellerId} AND status IN ('processing', 'shipped')
    RETURNING id`;
  return rows.length > 0;
}

/** Buyer-only: shipped -> delivered, stamping delivered_at (starts the 48h refund window). Conditional in SQL. */
export async function markOrderDelivered(orderId: string, buyerId: string): Promise<boolean> {
  const rows = await sql()`
    UPDATE orders SET status = 'delivered', delivered_at = ${Date.now()}, updated_at = ${Date.now()}
    WHERE id = ${orderId} AND buyer_id = ${buyerId} AND status = 'shipped'
    RETURNING id`;
  return rows.length > 0;
}

// ─── Messages ─────────────────────────────────────────────────────────────────
export async function sendMessage(message: Message): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO messages (id, sender_id, sender_name, receiver_id, item_id, text, read, created_at, reply_to_id, reply_to_text, reply_to_sender)
    VALUES (
      ${message.id}, ${message.senderId}, ${message.senderName}, ${message.receiverId},
      ${message.itemId}, ${message.text}, false, ${message.createdAt},
      ${message.replyToId ?? null}, ${message.replyToText ?? null}, ${message.replyToSender ?? null}
    )
  `;
}

export async function getConversation(userId: string, itemId: string, otherUserId: string, limit = 50): Promise<Message[]> {
  const db = sql();
  // Newest `limit` messages (B-03): inner query takes the latest rows, outer re-sorts oldest-first.
  const msgRows = await db`
    SELECT * FROM (
      SELECT * FROM messages
      WHERE item_id = ${itemId}
        AND (
          (sender_id = ${userId} AND receiver_id = ${otherUserId})
          OR (sender_id = ${otherUserId} AND receiver_id = ${userId})
        )
      ORDER BY created_at DESC
      LIMIT ${limit}
    ) t
    ORDER BY created_at ASC
  `;
  const msgIds = msgRows.map(m => m.id as string);
  const reactRows = msgIds.length === 0 ? [] : await db`
    SELECT message_id, user_id, emoji FROM message_reactions
    WHERE message_id = ANY(${msgIds})
  `;

  // Build emoji → userIds map per message
  const reactionMap: Record<string, Record<string, string[]>> = {};
  for (const r of reactRows) {
    const mid = r.message_id as string;
    const emoji = r.emoji as string;
    const uid = r.user_id as string;
    if (!reactionMap[mid]) reactionMap[mid] = {};
    if (!reactionMap[mid][emoji]) reactionMap[mid][emoji] = [];
    reactionMap[mid][emoji].push(uid);
  }

  return msgRows.map(row => ({
    ...rowToMessage(row),
    reactions: reactionMap[row.id as string] ?? {},
  }));
}

export async function markMessagesRead(userId: string, senderId: string, itemId: string): Promise<void> {
  const db = sql();
  await db`
    UPDATE messages SET read = true
    WHERE receiver_id = ${userId} AND sender_id = ${senderId} AND item_id = ${itemId} AND NOT read
  `;
}

/** Mark ALL unread messages from senderId to userId as read (across all items). */
export async function markAllMessagesReadFromSender(userId: string, senderId: string): Promise<void> {
  const db = sql();
  await db`
    UPDATE messages SET read = true
    WHERE receiver_id = ${userId} AND sender_id = ${senderId} AND NOT read
  `;
}

/** Fetch all messages between two users regardless of item, ordered oldest-first.
 *  Joins items table to provide item context (title, image, price) for item-related messages.
 */
export async function getAllMessagesBetween(userId: string, otherUserId: string, limit = 100): Promise<Message[]> {
  const db = sql();
  // Newest `limit` messages (B-03): inner query takes the latest rows, outer re-sorts oldest-first.
  const msgRows = await db`
    SELECT * FROM (
      SELECT m.*,
        CASE WHEN m.item_id != 'dm' THEN i.title ELSE NULL END AS item_title,
        CASE WHEN m.item_id != 'dm' THEN (i.images::jsonb->>0) ELSE NULL END AS item_image,
        CASE WHEN m.item_id != 'dm' THEN i.price ELSE NULL END AS item_price
      FROM messages m
      LEFT JOIN items i ON i.id = m.item_id AND m.item_id != 'dm'
      WHERE (
        (m.sender_id = ${userId} AND m.receiver_id = ${otherUserId})
        OR (m.sender_id = ${otherUserId} AND m.receiver_id = ${userId})
      )
      ORDER BY m.created_at DESC
      LIMIT ${limit}
    ) t
    ORDER BY created_at ASC
  `;
  const msgIds = msgRows.map(m => m.id as string);
  const reactRows = msgIds.length === 0 ? [] : await db`
    SELECT message_id, user_id, emoji FROM message_reactions
    WHERE message_id = ANY(${msgIds})
  `;

  const reactionMap: Record<string, Record<string, string[]>> = {};
  for (const r of reactRows) {
    const mid = r.message_id as string;
    const emoji = r.emoji as string;
    const uid = r.user_id as string;
    if (!reactionMap[mid]) reactionMap[mid] = {};
    if (!reactionMap[mid][emoji]) reactionMap[mid][emoji] = [];
    reactionMap[mid][emoji].push(uid);
  }

  return msgRows.map(row => ({
    ...rowToMessage(row),
    reactions: reactionMap[row.id as string] ?? {},
  }));
}

export async function getOrderCount(userId: string, role: 'buyer' | 'seller'): Promise<number> {
  const db = sql();
  const rows = role === 'buyer'
    ? await db`SELECT COUNT(*) as c FROM orders WHERE buyer_id = ${userId}`
    : await db`SELECT COUNT(*) as c FROM orders WHERE seller_id = ${userId}`;
  return Number(rows[0]?.c ?? 0);
}

export async function getConversationList(userId: string): Promise<ConversationPreview[]> {
  const db = sql();
  // Group by user PAIR only — one row per unique conversation partner regardless of item
  const rows = await db`
    SELECT * FROM (
      SELECT DISTINCT ON (
        LEAST(m.sender_id, m.receiver_id),
        GREATEST(m.sender_id, m.receiver_id)
      )
        m.item_id,
        m.text AS last_message,
        m.created_at AS last_message_at,
        CASE WHEN m.sender_id = ${userId} THEN m.receiver_id ELSE m.sender_id END AS other_user_id,
        CASE WHEN m.sender_id = ${userId} THEN COALESCE(u.name, 'User') ELSE m.sender_name END AS other_user_name,
        u.avatar AS other_user_avatar,
        CASE WHEN m.item_id != 'dm' THEN COALESCE(i.title, '') ELSE '' END AS item_title,
        -- unread = any unread message from the other person in this pair
        EXISTS (
          SELECT 1 FROM messages x
          WHERE x.receiver_id = ${userId}
            AND x.sender_id = (CASE WHEN m.sender_id = ${userId} THEN m.receiver_id ELSE m.sender_id END)
            AND NOT x.read
        ) AS unread
      FROM messages m
      LEFT JOIN items i ON i.id = m.item_id AND m.item_id != 'dm'
      LEFT JOIN users u ON u.id = CASE WHEN m.sender_id = ${userId} THEN m.receiver_id ELSE m.sender_id END
      WHERE m.sender_id = ${userId} OR m.receiver_id = ${userId}
      ORDER BY
        LEAST(m.sender_id, m.receiver_id),
        GREATEST(m.sender_id, m.receiver_id),
        m.created_at DESC
    ) t
    ORDER BY t.last_message_at DESC
  `;
  return rows.map(r => ({
    itemId: r.item_id as string,
    itemTitle: r.item_title as string,
    otherUserId: r.other_user_id as string,
    otherUserName: r.other_user_name as string,
    otherUserAvatar: (r.other_user_avatar as string | null) ?? null,
    lastMessage: r.last_message as string,
    lastMessageAt: Number(r.last_message_at),
    unread: r.unread as boolean,
  }));
}

/**
 * Add/remove the caller's reaction. Returns null if the message does not exist or
 * the caller is neither its sender nor its receiver (S-14).
 */
export async function toggleReaction(messageId: string, userId: string, emoji: string): Promise<'added' | 'removed' | null> {
  const db = sql();
  const allowed = await db`
    SELECT 1 FROM messages WHERE id = ${messageId} AND (sender_id = ${userId} OR receiver_id = ${userId})
  `;
  if (allowed.length === 0) return null;
  const existing = await db`
    SELECT 1 FROM message_reactions WHERE message_id = ${messageId} AND user_id = ${userId} AND emoji = ${emoji}
  `;
  if (existing.length > 0) {
    await db`DELETE FROM message_reactions WHERE message_id = ${messageId} AND user_id = ${userId} AND emoji = ${emoji}`;
    return 'removed';
  } else {
    await db`INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (${messageId}, ${userId}, ${emoji}, ${Date.now()})`;
    return 'added';
  }
}

export async function getUnreadMessageCount(userId: string): Promise<number> {
  const db = sql();
  const rows = await db`SELECT COUNT(*) as c FROM messages WHERE receiver_id = ${userId} AND NOT read`;
  return Number(rows[0]?.c ?? 0);
}

// ─── Daily Drop cache ────────────────────────────────────────────────────────
/** Today's (UTC) cached drop for a user, plus how many Claude generations it has cost today. */
export async function getDailyDrop<T = unknown>(userId: string): Promise<{ payload: T; generations: number } | null> {
  await initDb();
  const rows = await sql()`
    SELECT payload, generations FROM daily_drops WHERE user_id = ${userId} AND day = CURRENT_DATE`;
  return rows[0] ? { payload: rows[0].payload as T, generations: Number(rows[0].generations) } : null;
}

/** Insert/replace today's drop and bump the generation counter (DB-enforced cap works without Redis). */
export async function saveDailyDrop(userId: string, payload: unknown): Promise<void> {
  await sql()`
    INSERT INTO daily_drops (user_id, day, payload, generations, created_at)
    VALUES (${userId}, CURRENT_DATE, ${JSON.stringify(payload)}::jsonb, 1, ${Date.now()})
    ON CONFLICT (user_id, day) DO UPDATE
      SET payload = EXCLUDED.payload, generations = daily_drops.generations + 1, created_at = EXCLUDED.created_at`;
}

// ─── DB init (called from seed route) ────────────────────────────────────────
export async function ensureSchema(): Promise<void> {
  await initDb();
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function rowToOrder(row: Record<string, unknown>): Order {
  return {
    id: row.id as string,
    buyerId: row.buyer_id as string,
    sellerId: row.seller_id as string,
    itemId: row.item_id as string,
    amount: row.amount as number,
    status: row.status as Order['status'],
    shippingAddress: row.shipping_address as string | undefined,
    trackingNumber: row.tracking_number as string | undefined,
    deliveredAt: row.delivered_at != null ? Number(row.delivered_at) : undefined,
    refundRequestedAt: row.refund_requested_at != null ? Number(row.refund_requested_at) : undefined,
    refundReason: (row.refund_reason as string | null) ?? undefined,
    refundedAt: row.refunded_at != null ? Number(row.refunded_at) : undefined,
    stripePaymentIntentId: (row.stripe_payment_intent_id as string | null) ?? undefined,
    stripeSessionId: (row.stripe_session_id as string | null) ?? undefined,
    resellListingId: (row.resell_listing_id as string | null) ?? undefined,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function rowToMessage(row: Record<string, unknown>): Message {
  return {
    id: row.id as string,
    senderId: row.sender_id as string,
    senderName: row.sender_name as string,
    receiverId: row.receiver_id as string,
    itemId: row.item_id as string,
    text: row.text as string,
    read: row.read as boolean,
    createdAt: Number(row.created_at),
    replyToId: (row.reply_to_id as string | null) ?? null,
    replyToText: (row.reply_to_text as string | null) ?? null,
    replyToSender: (row.reply_to_sender as string | null) ?? null,
    reactions: {},
    itemTitle: (row.item_title as string | null) ?? null,
    itemImage: (row.item_image as string | null) ?? null,
    itemPrice: row.item_price != null ? Number(row.item_price) : null,
  };
}

function rowToItem(row: Record<string, unknown>): Item {
  return {
    id: row.id as string,
    sellerId: row.seller_id as string,
    sellerName: row.seller_name as string,
    title: row.title as string,
    description: row.description as string,
    price: row.price as number,
    images: typeof row.images === 'string' ? JSON.parse(row.images) : row.images as string[],
    category: row.category as string,
    subcategory: row.subcategory as string,
    styles: typeof row.styles === 'string' ? JSON.parse(row.styles) : row.styles as string[],
    colors: typeof row.colors === 'string' ? JSON.parse(row.colors) : row.colors as string[],
    size: row.size as string,
    brand: row.brand as string,
    condition: row.condition as Item['condition'],
    priceRange: row.price_range as number,
    createdAt: Number(row.created_at),
    likes: row.likes as number,
    views: row.views as number,
    sold: row.sold as boolean,
  };
}

// ─── Recommendation engine ────────────────────────────────────────────────────

function rowToTasteProfile(r: Record<string, unknown>): TasteProfile {
  return {
    userId: r.user_id as string,
    outdoorScore: Number(r.outdoor_score),
    streetwearScore: Number(r.streetwear_score),
    luxuryScore: Number(r.luxury_score),
    minimalScore: Number(r.minimal_score),
    preppyScore: Number(r.preppy_score),
    vintageScore: Number(r.vintage_score),
    topsScore: Number(r.tops_score),
    bottomsScore: Number(r.bottoms_score),
    dressesScore: Number(r.dresses_score),
    outerwearScore: Number(r.outerwear_score),
    shoesScore: Number(r.shoes_score),
    accessoriesScore: Number(r.accessories_score),
    budgetScore: Number(r.budget_score),
    midrangeScore: Number(r.midrange_score),
    premiumScore: Number(r.premium_score),
    luxuryTierScore: Number(r.luxury_tier_score),
    mintConditionScore: Number(r.mint_condition_score),
    excellentConditionScore: Number(r.excellent_condition_score),
    goodConditionScore: Number(r.good_condition_score),
    fairConditionScore: Number(r.fair_condition_score),
    totalInteractions: Number(r.total_interactions),
    lastInteractionAt: r.last_interaction_at ? Number(r.last_interaction_at) : null,
    updatedAt: Number(r.updated_at),
  };
}

function rowToClassification(r: Record<string, unknown>): ItemClassification {
  return {
    itemId: r.item_id as string,
    sellerId: r.seller_id as string,
    primaryStyle: r.primary_style as string,
    category: r.category as string,
    priceTier: r.price_tier as PriceTier,
    condition: r.condition as string,
    outdoorConfidence: Number(r.outdoor_confidence),
    streetwearConfidence: Number(r.streetwear_confidence),
    luxuryConfidence: Number(r.luxury_confidence),
    minimalConfidence: Number(r.minimal_confidence),
    preppyConfidence: Number(r.preppy_confidence),
    vintageConfidence: Number(r.vintage_confidence),
    brandTierScore: Number(r.brand_tier_score),
    trendScore: Number(r.trend_score),
    classifiedAt: Number(r.classified_at),
    aiAssisted: r.ai_assisted as boolean,
  };
}

/** Get (or create) a user's taste profile */
export async function getTasteProfile(userId: string): Promise<TasteProfile> {
  const db = sql();
  await db`
    INSERT INTO user_taste_profiles_v2 (user_id, updated_at)
    VALUES (${userId}, ${Date.now()})
    ON CONFLICT (user_id) DO NOTHING
  `;
  const rows = await db`SELECT * FROM user_taste_profiles_v2 WHERE user_id = ${userId}`;
  return rowToTasteProfile(rows[0]);
}

/** Persist updated taste profile values */
export async function saveTasteProfile(p: TasteProfile): Promise<void> {
  const db = sql();
  await db`
    UPDATE user_taste_profiles_v2 SET
      outdoor_score             = ${p.outdoorScore},
      streetwear_score          = ${p.streetwearScore},
      luxury_score              = ${p.luxuryScore},
      minimal_score             = ${p.minimalScore},
      preppy_score              = ${p.preppyScore},
      vintage_score             = ${p.vintageScore},
      tops_score                = ${p.topsScore},
      bottoms_score             = ${p.bottomsScore},
      dresses_score             = ${p.dressesScore},
      outerwear_score           = ${p.outerwearScore},
      shoes_score               = ${p.shoesScore},
      accessories_score         = ${p.accessoriesScore},
      budget_score              = ${p.budgetScore},
      midrange_score            = ${p.midrangeScore},
      premium_score             = ${p.premiumScore},
      luxury_tier_score         = ${p.luxuryTierScore},
      mint_condition_score      = ${p.mintConditionScore},
      excellent_condition_score = ${p.excellentConditionScore},
      good_condition_score      = ${p.goodConditionScore},
      fair_condition_score      = ${p.fairConditionScore},
      total_interactions        = ${p.totalInteractions},
      last_interaction_at       = ${p.lastInteractionAt ?? null},
      updated_at                = ${p.updatedAt}
    WHERE user_id = ${p.userId}
  `;
}

/** Record a raw user→item interaction for audit trail */
export async function recordInteraction(
  id: string,
  userId: string,
  itemId: string,
  action: string,
  actionStrength: number,
  timeViewingMs: number,
): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO user_interactions_v2 (id, user_id, item_id, action, action_strength, time_viewing_ms, created_at)
    VALUES (${id}, ${userId}, ${itemId}, ${action}, ${actionStrength}, ${timeViewingMs}, ${Date.now()})
    ON CONFLICT (id) DO NOTHING
  `;
}

/** Get a single item's classification (null if not yet classified) */
export async function getItemClassification(itemId: string): Promise<ItemClassification | null> {
  const db = sql();
  const rows = await db`SELECT * FROM item_classifications WHERE item_id = ${itemId}`;
  return rows[0] ? rowToClassification(rows[0]) : null;
}

/** Get classifications for a batch of item IDs */
export async function getItemClassifications(itemIds: string[]): Promise<Map<string, ItemClassification>> {
  if (itemIds.length === 0) return new Map();
  const db = sql();
  const rows = await db`SELECT * FROM item_classifications WHERE item_id = ANY(${itemIds})`;
  return new Map(rows.map(r => [r.item_id as string, rowToClassification(r)]));
}

/** Save (upsert) an item classification */
export async function saveItemClassification(c: ItemClassification): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO item_classifications (
      item_id, seller_id, primary_style, category, price_tier, condition,
      outdoor_confidence, streetwear_confidence, luxury_confidence,
      minimal_confidence, preppy_confidence, vintage_confidence,
      brand_tier_score, trend_score, classified_at, ai_assisted
    ) VALUES (
      ${c.itemId}, ${c.sellerId}, ${c.primaryStyle}, ${c.category}, ${c.priceTier}, ${c.condition},
      ${c.outdoorConfidence}, ${c.streetwearConfidence}, ${c.luxuryConfidence},
      ${c.minimalConfidence}, ${c.preppyConfidence}, ${c.vintageConfidence},
      ${c.brandTierScore}, ${c.trendScore}, ${c.classifiedAt}, ${c.aiAssisted}
    )
    ON CONFLICT (item_id) DO UPDATE SET
      primary_style          = EXCLUDED.primary_style,
      price_tier             = EXCLUDED.price_tier,
      condition              = EXCLUDED.condition,
      outdoor_confidence     = EXCLUDED.outdoor_confidence,
      streetwear_confidence  = EXCLUDED.streetwear_confidence,
      luxury_confidence      = EXCLUDED.luxury_confidence,
      minimal_confidence     = EXCLUDED.minimal_confidence,
      preppy_confidence      = EXCLUDED.preppy_confidence,
      vintage_confidence     = EXCLUDED.vintage_confidence,
      brand_tier_score       = EXCLUDED.brand_tier_score,
      trend_score            = EXCLUDED.trend_score,
      classified_at          = EXCLUDED.classified_at,
      ai_assisted            = EXCLUDED.ai_assisted
  `;
}

/** Get IDs of items not yet in item_classifications */
export async function getUnclassifiedItemIds(limit = 100): Promise<{ id: string; title: string; description: string; brand: string; price: number; category: string; sellerId: string }[]> {
  const db = sql();
  const rows = await db`
    SELECT i.id, i.title, i.description, i.brand, i.price, i.category, i.seller_id
    FROM items i
    LEFT JOIN item_classifications ic ON i.id = ic.item_id
    WHERE ic.item_id IS NULL
    ORDER BY i.created_at DESC
    LIMIT ${limit}
  `;
  return rows.map(r => ({
    id: r.id as string,
    title: r.title as string,
    description: r.description as string,
    brand: r.brand as string,
    price: Number(r.price),
    category: r.category as string,
    sellerId: r.seller_id as string,
  }));
}

/** Store a computed similarity score between two users */
export async function saveUserSimilarity(userAId: string, userBId: string, score: number): Promise<void> {
  const db = sql();
  const now = Date.now();
  await db`
    INSERT INTO user_similarities (user_a_id, user_b_id, similarity_score, calculated_at)
    VALUES (${userAId}, ${userBId}, ${score}, ${now})
    ON CONFLICT (user_a_id, user_b_id) DO UPDATE SET similarity_score = EXCLUDED.similarity_score, calculated_at = EXCLUDED.calculated_at
  `;
}

/** Find the most similar users to a given user */
export async function getSimilarUsers(userId: string, topN = 10): Promise<Array<{ userId: string; similarityScore: number }>> {
  const db = sql();
  const rows = await db`
    SELECT user_b_id, similarity_score
    FROM user_similarities
    WHERE user_a_id = ${userId}
    ORDER BY similarity_score DESC
    LIMIT ${topN}
  `;
  return rows.map(r => ({ userId: r.user_b_id as string, similarityScore: Number(r.similarity_score) }));
}

// ─── User preferences ─────────────────────────────────────────────────────────

export async function saveUserPreferences(prefs: UserPref): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO user_preferences (user_id, gender, top_sizes, bottom_sizes, shoe_sizes, styles, categories, budget_tier, updated_at)
    VALUES (
      ${prefs.userId}, ${prefs.gender},
      ${JSON.stringify(prefs.topSizes)}, ${JSON.stringify(prefs.bottomSizes)}, ${JSON.stringify(prefs.shoeSizes)},
      ${JSON.stringify(prefs.styles)}, ${JSON.stringify(prefs.categories)},
      ${prefs.budgetTier}, ${prefs.updatedAt}
    )
    ON CONFLICT (user_id) DO UPDATE SET
      gender      = EXCLUDED.gender,
      top_sizes   = EXCLUDED.top_sizes,
      bottom_sizes = EXCLUDED.bottom_sizes,
      shoe_sizes  = EXCLUDED.shoe_sizes,
      styles      = EXCLUDED.styles,
      categories  = EXCLUDED.categories,
      budget_tier = EXCLUDED.budget_tier,
      updated_at  = EXCLUDED.updated_at
  `;
}

/** True once the user has completed onboarding (a user_preferences row exists). */
export async function hasUserPreferences(userId: string): Promise<boolean> {
  const db = sql();
  const rows = await db`SELECT 1 FROM user_preferences WHERE user_id = ${userId} LIMIT 1`;
  return rows.length > 0;
}

export async function getUserPreferences(userId: string): Promise<UserPref | null> {
  const db = sql();
  const rows = await db`SELECT * FROM user_preferences WHERE user_id = ${userId}`;
  if (!rows[0]) return null;
  const r = rows[0];
  return {
    userId: r.user_id as string,
    gender: r.gender as string,
    topSizes: JSON.parse(r.top_sizes as string),
    bottomSizes: JSON.parse(r.bottom_sizes as string),
    shoeSizes: JSON.parse(r.shoe_sizes as string),
    styles: JSON.parse(r.styles as string),
    categories: JSON.parse(r.categories as string),
    budgetTier: r.budget_tier as number,
    updatedAt: Number(r.updated_at),
  };
}

// ─── Item editing ─────────────────────────────────────────────────────────────

type ItemUpdates = Partial<Pick<Item, 'title' | 'description' | 'price' | 'priceRange' | 'images' | 'condition' | 'brand' | 'size' | 'styles' | 'colors'>>;

export async function updateItem(itemId: string, sellerId: string, updates: ItemUpdates): Promise<Item | null> {
  const db = sql();
  // Each field updated separately so only changed fields touch the DB.
  // All queries guard on seller_id so only the owner can edit.
  if (updates.title !== undefined)
    await db`UPDATE items SET title = ${updates.title} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.description !== undefined)
    await db`UPDATE items SET description = ${updates.description} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.price !== undefined)
    await db`UPDATE items SET price = ${updates.price}, price_range = ${updates.priceRange ?? priceRangeFor(updates.price)} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;

  if (updates.images !== undefined)
    await db`UPDATE items SET images = ${JSON.stringify(updates.images)} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.condition !== undefined)
    await db`UPDATE items SET condition = ${updates.condition} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.brand !== undefined)
    await db`UPDATE items SET brand = ${updates.brand} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.size !== undefined)
    await db`UPDATE items SET size = ${updates.size} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.styles !== undefined)
    await db`UPDATE items SET styles = ${JSON.stringify(updates.styles)} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  if (updates.colors !== undefined)
    await db`UPDATE items SET colors = ${JSON.stringify(updates.colors)} WHERE id = ${itemId} AND seller_id = ${sellerId} AND NOT sold`;
  return getItemById(itemId);
}

/** All user IDs that have taste profiles (for similarity batch job) */
export async function getAllTasteProfileUserIds(): Promise<string[]> {
  const db = sql();
  const rows = await db`SELECT user_id FROM user_taste_profiles_v2 WHERE total_interactions >= 3`;
  return rows.map(r => r.user_id as string);
}

// ─── Preferred sizes ─────────────────────────────────────────────────────────

export async function savePreferredSizes(userId: string, sizes: string[]): Promise<void> {
  await initDb();
  const db = sql();
  await db`UPDATE users SET preferred_sizes = ${JSON.stringify(sizes)} WHERE id = ${userId}`;
}

export async function getPreferredSizes(userId: string): Promise<string[]> {
  await initDb();
  const db = sql();
  const rows = await db`SELECT preferred_sizes FROM users WHERE id = ${userId}`;
  if (!rows[0]) return [];
  const raw = rows[0].preferred_sizes as string | null;
  try { return raw ? JSON.parse(raw) : []; } catch { return []; }
}

// ─── Collections / boards ─────────────────────────────────────────────────────

export interface Collection {
  id: string;
  userId: string;
  name: string;
  emoji: string;
  createdAt: number;
  itemCount: number;
  previewImages: string[];
}

export async function getCollections(userId: string): Promise<Collection[]> {
  const db = sql();
  // Single query: collections + counts + top-3 preview images, fetched together.
  // Window function ranks items per collection by added_at; we keep only rank <= 3.
  const rows = await db`
    WITH ranked_items AS (
      SELECT ci.collection_id, i.images,
             ROW_NUMBER() OVER (PARTITION BY ci.collection_id ORDER BY ci.added_at DESC) AS rn
      FROM collection_items ci
      JOIN items i ON i.id = ci.item_id
    ),
    previews AS (
      SELECT collection_id, json_agg(images ORDER BY rn) AS preview_images
      FROM ranked_items
      WHERE rn <= 3
      GROUP BY collection_id
    )
    SELECT c.id, c.user_id, c.name, c.emoji, c.created_at,
           COUNT(ci.item_id)::int AS item_count,
           p.preview_images
    FROM collections c
    LEFT JOIN collection_items ci ON ci.collection_id = c.id
    LEFT JOIN previews p ON p.collection_id = c.id
    WHERE c.user_id = ${userId}
    GROUP BY c.id, p.preview_images
    ORDER BY c.created_at DESC
  `;

  return rows.map(r => {
    // preview_images is an array of `images` JSON values (string or array per row).
    // Take the first image of each item, in order, drop empties.
    const raw = (r.preview_images as unknown[] | null) ?? [];
    const previews = raw
      .map(v => {
        const imgs = typeof v === 'string' ? JSON.parse(v) : (v as string[]);
        return imgs?.[0] ?? '';
      })
      .filter(Boolean) as string[];
    return {
      id: r.id as string,
      userId: r.user_id as string,
      name: r.name as string,
      emoji: r.emoji as string,
      createdAt: Number(r.created_at),
      itemCount: Number(r.item_count),
      previewImages: previews,
    };
  });
}

export async function createCollection(userId: string, name: string, emoji: string): Promise<Collection> {
  const db = sql();
  const id = `col_${randomUUID()}`;
  const now = Date.now();
  await db`INSERT INTO collections (id, user_id, name, emoji, created_at) VALUES (${id}, ${userId}, ${name}, ${emoji}, ${now})`;
  return { id, userId, name, emoji, createdAt: now, itemCount: 0, previewImages: [] };
}

export async function deleteCollection(id: string, userId: string): Promise<void> {
  const db = sql();
  await db`DELETE FROM collections WHERE id = ${id} AND user_id = ${userId}`;
}

/**
 * All three functions below are scoped to the collection owner in SQL (S-R06).
 * Returns false when the collection does not exist or belongs to someone else.
 */
export async function addItemToCollection(collectionId: string, userId: string, itemId: string): Promise<boolean> {
  const rows = await sql()`
    WITH owned AS (
      SELECT id FROM collections WHERE id = ${collectionId} AND user_id = ${userId}
    ), ins AS (
      INSERT INTO collection_items (collection_id, item_id, added_at)
      SELECT o.id, ${itemId}, ${Date.now()} FROM owned o
      WHERE EXISTS (SELECT 1 FROM items WHERE id = ${itemId})
      ON CONFLICT (collection_id, item_id) DO NOTHING
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM owned) AS owned`;
  return Number(rows[0]?.owned ?? 0) > 0;
}

export async function removeItemFromCollection(collectionId: string, userId: string, itemId: string): Promise<boolean> {
  const rows = await sql()`
    WITH owned AS (
      SELECT id FROM collections WHERE id = ${collectionId} AND user_id = ${userId}
    ), del AS (
      DELETE FROM collection_items
      WHERE collection_id IN (SELECT id FROM owned) AND item_id = ${itemId}
      RETURNING 1
    )
    SELECT (SELECT count(*) FROM owned) AS owned`;
  return Number(rows[0]?.owned ?? 0) > 0;
}

/** Items in a collection, or null if it is not the caller's collection. */
export async function getCollectionItems(collectionId: string, userId: string): Promise<Item[] | null> {
  const db = sql();
  const owned = await db`SELECT 1 FROM collections WHERE id = ${collectionId} AND user_id = ${userId}`;
  if (owned.length === 0) return null;
  const rows = await db`
    SELECT i.* FROM items i
    JOIN collection_items ci ON i.id = ci.item_id
    JOIN collections c ON c.id = ci.collection_id
    WHERE ci.collection_id = ${collectionId} AND c.user_id = ${userId}
    ORDER BY ci.added_at DESC
  `;
  return rows.map(rowToItem);
}

/** Returns the collection IDs that contain a given item (for the current user) */
export async function getItemCollections(userId: string, itemId: string): Promise<string[]> {
  const db = sql();
  const rows = await db`
    SELECT ci.collection_id FROM collection_items ci
    JOIN collections c ON c.id = ci.collection_id
    WHERE c.user_id = ${userId} AND ci.item_id = ${itemId}
  `;
  return rows.map(r => r.collection_id as string);
}

// ─── Undo swipe ───────────────────────────────────────────────────────────────

/** Removes a previously recorded swipe and corrects the like counter. */
export async function undoSwipe(userId: string, itemId: string): Promise<void> {
  const db = sql();
  const existing = await db`SELECT action FROM swipes WHERE user_id = ${userId} AND item_id = ${itemId} LIMIT 1`;
  if (!existing[0]) return;
  const action = existing[0].action as string;
  await db`DELETE FROM swipes WHERE user_id = ${userId} AND item_id = ${itemId}`;
  if (action === 'like' || action === 'superlike') {
    await db`UPDATE items SET likes = GREATEST(0, likes - 1) WHERE id = ${itemId}`;
  }
}

// ─── Resell ───────────────────────────────────────────────────────────────────

function rowToResellListing(r: Record<string, unknown>): ResellListing {
  return {
    id: r.id as string,
    originalOrderId: r.original_order_id as string,
    sellerUserId: r.seller_user_id as string,
    itemId: r.item_id as string,
    condition: r.condition as ResellListing['condition'],
    price: Number(r.price),
    images: typeof r.images === 'string' ? JSON.parse(r.images) : (r.images as string[]),
    status: r.status as ResellListing['status'],
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
}

function rowToResellPriceHistory(r: Record<string, unknown>): ResellPriceHistory {
  return {
    id: r.id as string,
    itemId: r.item_id as string,
    orderId: r.order_id as string,
    sellerUserId: r.seller_user_id as string,
    price: Number(r.price),
    condition: r.condition as string,
    createdAt: Number(r.created_at),
  };
}

export async function createResellListing(listing: ResellListing): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO resell_listings (
      id, original_order_id, seller_user_id, item_id, condition,
      price, images, status, created_at, updated_at
    ) VALUES (
      ${listing.id}, ${listing.originalOrderId}, ${listing.sellerUserId},
      ${listing.itemId}, ${listing.condition}, ${listing.price},
      ${JSON.stringify(listing.images)}, ${listing.status},
      ${listing.createdAt}, ${listing.updatedAt}
    )
    ON CONFLICT (id) DO NOTHING
  `;
}

export async function getResellListings(
  itemId: string,
): Promise<(ResellListing & { sellerName: string; sellerReputation: number })[]> {
  const db = sql();
  const rows = await db`
    SELECT rl.*, u.name AS seller_name, COALESCE(u.reseller_reputation, 0) AS seller_reputation
    FROM resell_listings rl
    JOIN users u ON u.id = rl.seller_user_id
    WHERE rl.item_id = ${itemId} AND rl.status = 'active'
    ORDER BY rl.price ASC
  `;
  return rows.map(r => ({
    ...rowToResellListing(r),
    sellerName: r.seller_name as string,
    sellerReputation: Number(r.seller_reputation),
  }));
}

export async function getResellListingById(id: string): Promise<ResellListing | null> {
  const db = sql();
  const rows = await db`SELECT * FROM resell_listings WHERE id = ${id}`;
  return rows[0] ? rowToResellListing(rows[0]) : null;
}

export async function getResellPriceHistory(itemId: string): Promise<ResellPriceHistory[]> {
  const db = sql();
  const rows = await db`
    SELECT * FROM resell_price_history
    WHERE item_id = ${itemId}
    ORDER BY created_at DESC
    LIMIT 50
  `;
  return rows.map(rowToResellPriceHistory);
}

export async function addResellPriceHistory(entry: ResellPriceHistory): Promise<void> {
  const db = sql();
  await db`
    INSERT INTO resell_price_history (id, item_id, order_id, seller_user_id, price, condition, created_at)
    VALUES (${entry.id}, ${entry.itemId}, ${entry.orderId}, ${entry.sellerUserId}, ${entry.price}, ${entry.condition}, ${entry.createdAt})
    ON CONFLICT (id) DO NOTHING
  `;
}

/**
 * Atomically inserts a resell listing and its first price-history entry.
 * Uses an explicit BEGIN/COMMIT transaction so both rows land together or
 * neither does — preventing a listing with no price history.
 */
export async function createResellListingWithHistory(
  listing: ResellListing,
  historyEntry: ResellPriceHistory,
): Promise<void> {
  const db = sql();
  // Non-interactive transaction: the neon() HTTP driver batches these into one
  // atomic request. A BEGIN/COMMIT pair across separate db`` calls would NOT be
  // atomic (each tagged call is its own stateless HTTP request), so use the
  // driver's transaction() helper to get real all-or-nothing semantics.
  await db.transaction([
    db`
      INSERT INTO resell_listings (
        id, original_order_id, seller_user_id, item_id, condition,
        price, images, status, created_at, updated_at
      ) VALUES (
        ${listing.id}, ${listing.originalOrderId}, ${listing.sellerUserId},
        ${listing.itemId}, ${listing.condition}, ${listing.price},
        ${JSON.stringify(listing.images)}, ${listing.status},
        ${listing.createdAt}, ${listing.updatedAt}
      )
      ON CONFLICT (id) DO NOTHING
    `,
    db`
      INSERT INTO resell_price_history (id, item_id, order_id, seller_user_id, price, condition, created_at)
      VALUES (${historyEntry.id}, ${historyEntry.itemId}, ${historyEntry.orderId}, ${historyEntry.sellerUserId}, ${historyEntry.price}, ${historyEntry.condition}, ${historyEntry.createdAt})
      ON CONFLICT (id) DO NOTHING
    `,
  ]);
}

export async function getOrderHoldExpiresAt(orderId: string): Promise<number | null> {
  const db = sql();
  const rows = await db`SELECT hold_expires_at FROM orders WHERE id = ${orderId}`;
  if (!rows[0] || rows[0].hold_expires_at == null) return null;
  return Number(rows[0].hold_expires_at);
}

export async function setOrderHold(orderId: string, holdExpiresAt: number): Promise<void> {
  const db = sql();
  await db`UPDATE orders SET hold_expires_at = ${holdExpiresAt}, updated_at = ${Date.now()} WHERE id = ${orderId}`;
}

export async function getUserWardrobe(
  userId: string,
): Promise<{ order: Order; item: Item | null; resellListing: ResellListing | null }[]> {
  const db = sql();
  const orderRows = await db`
    SELECT * FROM orders
    WHERE buyer_id = ${userId}
      AND status NOT IN ('pending_payment', 'cancelled', 'refunded')
    ORDER BY created_at DESC
    LIMIT 100
  `;
  if (orderRows.length === 0) return [];

  const itemIds = [...new Set(orderRows.map(r => r.item_id as string))];
  const orderIds = orderRows.map(r => r.id as string);

  const [itemRows, resellRows] = await Promise.all([
    db`SELECT * FROM items WHERE id = ANY(${itemIds})`,
    db`SELECT * FROM resell_listings WHERE original_order_id = ANY(${orderIds}) AND status = 'active'`,
  ]);

  const itemMap = new Map(itemRows.map(r => [r.id as string, rowToItem(r)]));
  const resellMap = new Map(resellRows.map(r => [r.original_order_id as string, rowToResellListing(r)]));

  return orderRows.map(r => ({
    order: rowToOrder(r),
    item: itemMap.get(r.item_id as string) ?? null,
    resellListing: resellMap.get(r.id as string) ?? null,
  }));
}

export async function markResellListingSold(listingId: string): Promise<void> {
  const db = sql();
  await db`
    UPDATE resell_listings SET status = 'sold', updated_at = ${Date.now()} WHERE id = ${listingId}
  `;
}

export async function getItemDemandSignal(
  itemId: string,
): Promise<{ likes: number; views: number; resellCount: number; avgResellPrice: number }> {
  const db = sql();
  const [itemRows, resellRows] = await Promise.all([
    db`SELECT likes, views FROM items WHERE id = ${itemId}`,
    db`SELECT COUNT(*)::int AS cnt, COALESCE(AVG(price), 0)::float AS avg_price FROM resell_price_history WHERE item_id = ${itemId}`,
  ]);
  const item = itemRows[0];
  const resell = resellRows[0];
  return {
    likes: item ? Number(item.likes) : 0,
    views: item ? Number(item.views) : 0,
    resellCount: resell ? Number(resell.cnt) : 0,
    avgResellPrice: resell ? Number(resell.avg_price) : 0,
  };
}

/** Item IDs liked by similar users that the target user hasn't seen */
export async function getCollaborativeItemIds(
  userId: string,
  similarUserIds: string[],
  limit = 40,
): Promise<Set<string>> {
  if (similarUserIds.length === 0) return new Set();
  const db = sql();
  const rows = await db`
    SELECT DISTINCT s.item_id
    FROM swipes s
    WHERE s.user_id = ANY(${similarUserIds})
      AND s.action IN ('like', 'superlike')
      AND s.item_id NOT IN (
        SELECT item_id FROM swipes WHERE user_id = ${userId}
      )
    LIMIT ${limit}
  `;
  return new Set(rows.map(r => r.item_id as string));
}


// ─── Stripe webhook idempotency ───────────────────────────────────────────────
/** A claim older than this is assumed to belong to a handler that died (timeout, deploy). */
export const WEBHOOK_CLAIM_TIMEOUT_MS = 5 * 60 * 1000;

export type WebhookClaim = 'claimed' | 'done' | 'busy';

/**
 * Claim a webhook event for processing, in one race-free statement.
 *  - 'claimed': this delivery should process the event (new, or taking over a stale 'processing' claim)
 *  - 'done':    already fully processed; acknowledge and skip
 *  - 'busy':    another delivery is processing it right now; answer 5xx so Stripe retries later
 * The claim is 'processing' until markWebhookEventDone; if the handler dies, a retry after
 * WEBHOOK_CLAIM_TIMEOUT_MS takes over instead of the event being lost. Pair with
 * releaseWebhookEvent when a handler throws.
 */
export async function claimWebhookEvent(eventId: string): Promise<WebhookClaim> {
  const db = sql();
  const now = Date.now();
  const rows = await db`
    INSERT INTO processed_webhook_events (event_id, processed_at, status)
    VALUES (${eventId}, ${now}, 'processing')
    ON CONFLICT (event_id) DO UPDATE SET processed_at = ${now}, status = 'processing'
      WHERE processed_webhook_events.status = 'processing'
        AND processed_webhook_events.processed_at < ${now - WEBHOOK_CLAIM_TIMEOUT_MS}
    RETURNING event_id`;
  if (rows.length > 0) return 'claimed';
  const cur = await db`SELECT status FROM processed_webhook_events WHERE event_id = ${eventId}`;
  return cur[0]?.status === 'processing' ? 'busy' : 'done';
}

export async function markWebhookEventDone(eventId: string): Promise<void> {
  const db = sql();
  await db`UPDATE processed_webhook_events SET status = 'done', processed_at = ${Date.now()} WHERE event_id = ${eventId}`;
}

/** Release a claim so Stripe's retry can reprocess the event. Call when a handler throws. */
export async function releaseWebhookEvent(eventId: string): Promise<void> {
  const db = sql();
  await db`DELETE FROM processed_webhook_events WHERE event_id = ${eventId}`;
}

// ─── Pre-launch waitlist ──────────────────────────────────────────────────────

export interface WaitlistEntry {
  id: string;
  email: string;
  referralCode: string;
  referredBy: string | null;
  position: number;        // raw join order
  effectivePosition: number; // position after referral skips
  referralCount: number;
  createdAt: number;
}

/** Total number of people on the waitlist. */
export async function getWaitlistCount(): Promise<number> {
  const db = sql();
  const rows = await db`SELECT COUNT(*)::int AS c FROM waitlist_signups`;
  return Number(rows[0]?.c ?? 0);
}

/** How many people signed up using the given referral code. */
export async function getReferralCount(referralCode: string): Promise<number> {
  const db = sql();
  const rows = await db`SELECT COUNT(*)::int AS c FROM waitlist_signups WHERE referred_by = ${referralCode}`;
  return Number(rows[0]?.c ?? 0);
}

// Referral perk, bounded so it can't be farmed to the top with disposable
// signups: each *counted* referral skips you up REFERRAL_BOOST spots, and only
// the first MAX_COUNTED_REFERRALS count. (Was 100/uncapped — 50 throwaway
// signups took anyone to #1.)
const REFERRAL_BOOST = 25;
const MAX_COUNTED_REFERRALS = 10;

function effectivePosition(position: number, referralCount: number): number {
  const counted = Math.min(referralCount, MAX_COUNTED_REFERRALS);
  return Math.max(1, position - counted * REFERRAL_BOOST);
}

/**
 * Canonical form of an email for de-duplication. Lowercase, trim, drop any
 * "+tag" subaddress, and strip dots from gmail/googlemail local parts (Gmail
 * ignores them) so `a.b+x@gmail.com` and `ab@gmail.com` collapse to one signup.
 * Prevents the referral mechanic from being farmed with address variants.
 */
function normalizeEmail(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at === -1) return trimmed;
  let local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  local = local.split('+')[0];
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

/** Collision-resistant referral code (8 hex chars from a UUID). */
function generateReferralCode(): string {
  return randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
}

/** Look up a waitlist entry by referral code, with live referral count + effective position. */
export async function getWaitlistEntry(referralCode: string): Promise<WaitlistEntry | null> {
  const db = sql();
  const rows = await db`SELECT * FROM waitlist_signups WHERE referral_code = ${referralCode}`;
  if (rows.length === 0) return null;
  const r = rows[0];
  const referralCount = await getReferralCount(referralCode);
  // join_order (sequence-assigned) is the canonical position; the legacy
  // `position` column is no longer written.
  const position = Number(r.join_order);
  return {
    id: r.id as string,
    email: r.email as string,
    referralCode: r.referral_code as string,
    referredBy: (r.referred_by as string | null) ?? null,
    position,
    effectivePosition: effectivePosition(position, referralCount),
    referralCount,
    createdAt: Number(r.created_at),
  };
}

/** Look up a waitlist entry by email (for idempotent re-signups). */
export async function getWaitlistEntryByEmail(email: string): Promise<WaitlistEntry | null> {
  const db = sql();
  const rows = await db`SELECT referral_code FROM waitlist_signups WHERE email = ${normalizeEmail(email)}`;
  if (rows.length === 0) return null;
  return getWaitlistEntry(rows[0].referral_code as string);
}

/**
 * Join the waitlist. Idempotent on the normalized email — re-signing up (or a
 * concurrent double-submit) returns the existing entry instead of erroring.
 * referredBy is the referral code of whoever invited them (validated to exist).
 */
export async function joinWaitlist(
  email: string,
  referredBy: string | null,
  utm: { source?: string | null; medium?: string | null; campaign?: string | null },
): Promise<WaitlistEntry> {
  const db = sql();
  const normalized = normalizeEmail(email);

  // Only honor a referral code that actually exists.
  let validReferrer: string | null = null;
  if (referredBy) {
    const refRows = await db`SELECT 1 FROM waitlist_signups WHERE referral_code = ${referredBy}`;
    if (refRows.length > 0) validReferrer = referredBy;
  }

  const id = `wl_${randomUUID()}`;
  const referralCode = generateReferralCode();
  const now = Date.now();

  // Atomic insert-or-noop. position is left 0 (legacy column, NOT NULL) — the
  // real position comes from the sequence-backed join_order default. ON CONFLICT
  // makes concurrent/duplicate signups a no-op rather than a unique-violation 500.
  const inserted = await db`
    INSERT INTO waitlist_signups (id, email, referral_code, referred_by, position, utm_source, utm_medium, utm_campaign, created_at)
    VALUES (${id}, ${normalized}, ${referralCode}, ${validReferrer}, 0,
            ${utm.source ?? null}, ${utm.medium ?? null}, ${utm.campaign ?? null}, ${now})
    ON CONFLICT (email) DO NOTHING
    RETURNING referral_code
  `;

  // No row inserted → already on the list (or lost the race). Return the winner.
  const code = inserted.length > 0
    ? (inserted[0].referral_code as string)
    : (await db`SELECT referral_code FROM waitlist_signups WHERE email = ${normalized}`)[0]?.referral_code as string | undefined;

  if (!code) throw new Error('WAITLIST_JOIN_FAILED');
  return (await getWaitlistEntry(code))!;
}

// ─── Launch gating: waitlist → Clerk invitations ──────────────────────────────

/**
 * The next `limit` un-invited signups, in the order they should be let in:
 * by effective position (referral skips honored), then raw join order. Returns
 * both the id (to mark invited) and email (to send the Clerk invitation).
 */
export async function getUninvitedBatch(limit: number): Promise<{ id: string; email: string }[]> {
  const db = sql();
  const rows = await db`
    SELECT w.id, w.email,
      GREATEST(1, w.join_order - LEAST(
        (SELECT COUNT(*) FROM waitlist_signups r WHERE r.referred_by = w.referral_code),
        ${MAX_COUNTED_REFERRALS}
      ) * ${REFERRAL_BOOST}) AS eff
    FROM waitlist_signups w
    WHERE w.invited = FALSE
    ORDER BY eff ASC, w.join_order ASC
    LIMIT ${limit}
  `;
  return rows.map(r => ({ id: r.id as string, email: r.email as string }));
}

/** Mark the given signups as invited. */
export async function markWaitlistInvited(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = sql();
  await db`UPDATE waitlist_signups SET invited = TRUE, invited_at = ${Date.now()} WHERE id = ANY(${ids})`;
}

/** Count of signups not yet invited (for the admin release endpoint's summary). */
export async function getUninvitedCount(): Promise<number> {
  const db = sql();
  const rows = await db`SELECT COUNT(*)::int AS c FROM waitlist_signups WHERE invited = FALSE`;
  return Number(rows[0]?.c ?? 0);
}

/** A message the caller took part in, for building server-derived reply previews (S-14). */
export async function getReplyTarget(
  messageId: string, userId: string, otherUserId: string,
): Promise<{ id: string; text: string; senderName: string } | null> {
  const db = sql();
  const rows = await db`
    SELECT id, text, sender_name FROM messages
    WHERE id = ${messageId}
      AND ((sender_id = ${userId} AND receiver_id = ${otherUserId})
        OR (sender_id = ${otherUserId} AND receiver_id = ${userId}))
  `;
  return rows[0] ? { id: rows[0].id as string, text: rows[0].text as string, senderName: rows[0].sender_name as string } : null;
}
