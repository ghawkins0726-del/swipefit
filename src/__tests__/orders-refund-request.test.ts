import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, db } = vi.hoisted(() => ({
  authMock: vi.fn(),
  db: {
    getOrderById: vi.fn(),
    requestOrderRefund: vi.fn(),
    createNotification: vi.fn(),
    getItemById: vi.fn(),
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));

import { POST } from '@/app/api/orders/refund-request/route';
import { NextRequest } from 'next/server';

const order = {
  id: 'o1', buyerId: 'buyer1', sellerId: 'seller1', itemId: 'i1',
  amount: 85, status: 'delivered' as const,
  deliveredAt: Date.now() - 1000,
  createdAt: Date.now(), updatedAt: Date.now(),
};

function post(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/orders/refund-request', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ userId: 'buyer1' });
  db.getOrderById.mockResolvedValue({ ...order });
  db.requestOrderRefund.mockResolvedValue(true);
  db.getItemById.mockResolvedValue({ title: 'Jacket' });
  db.createNotification.mockResolvedValue(undefined);
});

describe('POST /api/orders/refund-request - validation', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    expect((await POST(post({ orderId: 'o1', reason: 'Item damaged' }))).status).toBe(401);
  });

  it('400 when orderId is missing', async () => {
    expect((await POST(post({ reason: 'Item damaged' }))).status).toBe(400);
  });

  it('400 on malformed JSON', async () => {
    expect((await POST(post(null, '{nope'))).status).toBe(400);
  });

  it.each(['', 'ab', 'abcd'])('400 when reason is too short (%j)', async (reason) => {
    expect((await POST(post({ orderId: 'o1', reason }))).status).toBe(400);
    expect(db.requestOrderRefund).not.toHaveBeenCalled();
  });

  it('400 when reason exceeds 500 chars', async () => {
    expect((await POST(post({ orderId: 'o1', reason: 'x'.repeat(501) }))).status).toBe(400);
    expect(db.requestOrderRefund).not.toHaveBeenCalled();
  });

  it('404 when order does not exist', async () => {
    db.getOrderById.mockResolvedValue(null);
    expect((await POST(post({ orderId: 'nope', reason: 'Item damaged' }))).status).toBe(404);
  });

  it('403 when caller is the seller, not the buyer', async () => {
    authMock.mockResolvedValue({ userId: 'seller1' });
    expect((await POST(post({ orderId: 'o1', reason: 'Item damaged' }))).status).toBe(403);
    expect(db.requestOrderRefund).not.toHaveBeenCalled();
  });
});

describe('POST /api/orders/refund-request - refund window', () => {
  it('409 when requestOrderRefund returns false (outside 48h window)', async () => {
    db.requestOrderRefund.mockResolvedValue(false);
    expect((await POST(post({ orderId: 'o1', reason: 'Item damaged' }))).status).toBe(409);
    expect(db.createNotification).not.toHaveBeenCalled();
  });

  it('passes REFUND_WINDOW_MS (48h) to the SQL guard', async () => {
    await POST(post({ orderId: 'o1', reason: 'Wrong size' }));
    expect(db.requestOrderRefund).toHaveBeenCalledWith('o1', 'buyer1', 'Wrong size', 48 * 60 * 60 * 1000);
  });
});

describe('POST /api/orders/refund-request - success', () => {
  it('200 and notifies the seller', async () => {
    const res = await POST(post({ orderId: 'o1', reason: 'Item damaged on arrival' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);

    expect(db.createNotification).toHaveBeenCalledTimes(1);
    const notif = db.createNotification.mock.calls[0][0];
    expect(notif.userId).toBe('seller1');
    expect(notif.type).toBe('order');
  });

  it('trims the reason string', async () => {
    await POST(post({ orderId: 'o1', reason: '  Item damaged  ' }));
    expect(db.requestOrderRefund).toHaveBeenCalledWith('o1', 'buyer1', 'Item damaged', expect.any(Number));
  });

  it('succeeds even if notification fails (catch swallows)', async () => {
    db.createNotification.mockRejectedValue(new Error('DB error'));
    const res = await POST(post({ orderId: 'o1', reason: 'Wrong item shipped' }));
    expect(res.status).toBe(200);
  });
});
