import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the boundaries (auth + DB). The route's own authorization / transition
// logic is what is under test.
const { authMock, db } = vi.hoisted(() => ({
  authMock: vi.fn(),
  db: {
    getOrdersByUser: vi.fn(),
    getOrderById: vi.fn(),
    markOrderShipped: vi.fn(),
    markOrderDelivered: vi.fn(),
    getItemById: vi.fn(),
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));

vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));

import { PATCH, GET } from '@/app/api/orders/route';
import { NextRequest } from 'next/server';

const order = { id: 'o1', buyerId: 'buyer', sellerId: 'seller', itemId: 'i1', status: 'processing' };

function patch(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/orders', {
    method: 'PATCH',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ userId: 'seller' });
  db.getOrderById.mockResolvedValue(order);
  db.markOrderShipped.mockResolvedValue(true);
  db.markOrderDelivered.mockResolvedValue(true);
});

describe('PATCH /api/orders - request validation', () => {
  it('401 when unauthenticated, before touching the DB', async () => {
    authMock.mockResolvedValue({ userId: null });
    const res = await PATCH(patch({ orderId: 'o1', status: 'delivered' }));
    expect(res.status).toBe(401);
    expect(db.getOrderById).not.toHaveBeenCalled();
  });
  it('400 on malformed JSON', async () => {
    expect((await PATCH(patch(null, '{nope'))).status).toBe(400);
  });
  it('400 on missing or non-string orderId', async () => {
    expect((await PATCH(patch({ status: 'delivered' }))).status).toBe(400);
    expect((await PATCH(patch({ orderId: 123 }))).status).toBe(400);
  });
  it('404 for unknown order', async () => {
    db.getOrderById.mockResolvedValue(null);
    expect((await PATCH(patch({ orderId: 'zzz', status: 'delivered' }))).status).toBe(404);
  });
  it('403 for a user who is neither buyer nor seller', async () => {
    authMock.mockResolvedValue({ userId: 'stranger' });
    const res = await PATCH(patch({ orderId: 'o1', trackingNumber: 'ABC123' }));
    expect(res.status).toBe(403);
    expect(db.markOrderShipped).not.toHaveBeenCalled();
    expect(db.markOrderDelivered).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/orders - shipping (seller only)', () => {
  it('seller can mark shipped with tracking', async () => {
    const res = await PATCH(patch({ orderId: 'o1', trackingNumber: ' 1Z999 AA ' }));
    expect(res.status).toBe(200);
    expect(db.markOrderShipped).toHaveBeenCalledWith('o1', 'seller', '1Z999 AA');
  });
  it('buyer cannot mark shipped', async () => {
    authMock.mockResolvedValue({ userId: 'buyer' });
    const res = await PATCH(patch({ orderId: 'o1', trackingNumber: 'ABC' }));
    expect(res.status).toBe(403);
    expect(db.markOrderShipped).not.toHaveBeenCalled();
  });
  it.each(['a'.repeat(65), 'bad;drop', '<script>', 'x\ny'])('rejects invalid tracking %j', async t => {
    const res = await PATCH(patch({ orderId: 'o1', trackingNumber: t }));
    expect(res.status).toBe(400);
    expect(db.markOrderShipped).not.toHaveBeenCalled();
  });
  it('409 when the SQL guard refuses (order not in processing/shipped)', async () => {
    db.markOrderShipped.mockResolvedValue(false);
    expect((await PATCH(patch({ orderId: 'o1', trackingNumber: 'ABC' }))).status).toBe(409);
  });
});

describe('PATCH /api/orders - delivery (buyer only)', () => {
  beforeEach(() => authMock.mockResolvedValue({ userId: 'buyer' }));

  it('buyer can confirm delivery', async () => {
    const res = await PATCH(patch({ orderId: 'o1', status: 'delivered' }));
    expect(res.status).toBe(200);
    expect(db.markOrderDelivered).toHaveBeenCalledWith('o1', 'buyer');
  });
  it('seller cannot confirm delivery', async () => {
    authMock.mockResolvedValue({ userId: 'seller' });
    const res = await PATCH(patch({ orderId: 'o1', status: 'delivered' }));
    expect(res.status).toBe(403);
    expect(db.markOrderDelivered).not.toHaveBeenCalled();
  });
  it('409 when order has not shipped (SQL guard refuses)', async () => {
    db.markOrderDelivered.mockResolvedValue(false);
    expect((await PATCH(patch({ orderId: 'o1', status: 'delivered' }))).status).toBe(409);
  });
});

describe('PATCH /api/orders - every other status is rejected (S-R01)', () => {
  it.each(['processing', 'shipped', 'completed', 'cancelled', 'refunded', 'pending_payment', 'DELIVERED', '', 7, null])(
    'status %j -> 400, no DB writes',
    async status => {
      for (const user of ['buyer', 'seller']) {
        authMock.mockResolvedValue({ userId: user });
        const res = await PATCH(patch({ orderId: 'o1', status }));
        expect(res.status).toBe(400);
      }
      expect(db.markOrderShipped).not.toHaveBeenCalled();
      expect(db.markOrderDelivered).not.toHaveBeenCalled();
    },
  );
});

describe('GET /api/orders', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    const res = await GET(new NextRequest('http://localhost/api/orders?orderId=o1'));
    expect(res.status).toBe(401);
  });
  it('403 when requesting someone else\'s order', async () => {
    authMock.mockResolvedValue({ userId: 'stranger' });
    const res = await GET(new NextRequest('http://localhost/api/orders?orderId=o1'));
    expect(res.status).toBe(403);
    expect(db.getItemById).not.toHaveBeenCalled();
  });
});
