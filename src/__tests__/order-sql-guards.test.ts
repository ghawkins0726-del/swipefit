import { describe, it, expect, vi, beforeEach } from 'vitest';

// Capture the SQL that db.ts sends, without any database. The state-machine
// guarantees for orders and offers live in the WHERE clauses, so assert on them.
const calls: { text: string; values: unknown[] }[] = [];
let nextRows: unknown[] = [{ id: 'x' }];

vi.mock('@neondatabase/serverless', () => ({
  neon: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join('?').replace(/\s+/g, ' ').trim(), values });
    return Promise.resolve(nextRows);
  },
}));

vi.stubEnv('POSTGRES_URL', 'postgresql://stub:stub@localhost/stub');

const { markOrderShipped, markOrderDelivered, updateOfferStatus } = await import('@/lib/db');

const last = () => calls[calls.length - 1];
beforeEach(() => {
  calls.length = 0;
  nextRows = [{ id: 'x' }];
});

describe('markOrderShipped SQL', () => {
  it('only matches the seller, from processing or shipped', async () => {
    await markOrderShipped('o1', 'seller1', 'TRACK');
    expect(last().text).toContain('seller_id = ?');
    expect(last().text).toContain("status IN ('processing', 'shipped')");
    expect(last().text).toContain("status = 'shipped'");
    expect(last().values).toContain('seller1');
    expect(last().values).toContain('o1');
  });
  it('returns false when no row matched', async () => {
    nextRows = [];
    expect(await markOrderShipped('o1', 'seller1', 'T')).toBe(false);
  });
});

describe('markOrderDelivered SQL', () => {
  it('only matches the buyer, from shipped, and stamps delivered_at', async () => {
    await markOrderDelivered('o1', 'buyer1');
    expect(last().text).toContain('buyer_id = ?');
    expect(last().text).toContain("status = 'shipped'");
    expect(last().text).not.toContain("IN ('processing'");
    expect(last().text).toContain('delivered_at');
    expect(last().values).toContain('buyer1');
  });
  it('returns false when no row matched', async () => {
    nextRows = [];
    expect(await markOrderDelivered('o1', 'buyer1')).toBe(false);
  });
});

describe('updateOfferStatus SQL', () => {
  it.each(['accepted', 'declined', 'countered'] as const)('%s only moves live offers', async s => {
    await updateOfferStatus('of1', s, s === 'countered' ? 40 : undefined);
    expect(last().text).toContain("status IN ('pending', 'countered')");
  });
  it('stores the counter amount only for counters', async () => {
    await updateOfferStatus('of1', 'countered', 40);
    expect(last().text).toContain('counter_amount');
    await updateOfferStatus('of1', 'accepted');
    expect(last().text).not.toContain('counter_amount');
  });
});
