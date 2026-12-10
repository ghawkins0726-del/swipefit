/**
 * Regression test for B-01 / Q-01: feed personalisation was silently disabled
 * because preferences/Style DNA were looked up in a map that excluded every
 * swiped item. Run with: npx tsx scripts/test-feed-personalization.ts
 */
import assert from 'node:assert/strict';
import { buildUserPreferences } from '../src/lib/algorithm';
import { computeStyleDna } from '../src/lib/styleDna';
import type { Item, SwipeRecord } from '../src/lib/types';

const mkItem = (id: string, styles: string[]): Item => ({
  id, sellerId: 's', sellerName: 's', title: id, description: '', price: 50, images: [],
  category: 'tops', subcategory: 'tops', styles, colors: [], size: 'M', brand: 'x',
  condition: 'good', priceRange: 1, createdAt: Date.now(), likes: 0, views: 0, sold: false,
});
const swipedItems = Array.from({ length: 10 }, (_, i) => mkItem(`v${i}`, ['vintage']));
const swipes: SwipeRecord[] = swipedItems.map((it, i) => ({
  id: `sw${i}`, userId: 'u', itemId: it.id, action: 'like', timestamp: Date.now() - i * 1000,
}));

// What the feed route did before the fix: map holds only UNSEEN items -> every swipe lookup misses.
const unseenOnly = new Map<string, Item>([['fresh', mkItem('fresh', ['minimalist'])]]);
assert.equal(Object.keys(buildUserPreferences(swipes, unseenOnly).styles).length, 0, 'sanity: broken input yields empty prefs');

// After the fix: the map is built from the swiped items themselves.
const history = new Map(swipedItems.map(i => [i.id, i]));
const prefs = buildUserPreferences(swipes, history);
assert.ok((prefs.styles['vintage'] ?? 0) > 0, 'prefs.styles.vintage must be positive for a user who liked 10 vintage items');

const dna = computeStyleDna(swipes, new Map(swipedItems.map(i => [i.id, { styles: i.styles, priceRange: i.priceRange }])));
assert.ok(Object.values(dna.dimensions).some(v => v > 0), 'Style DNA must not be all zeros');
console.log('feed personalisation regression: OK');
