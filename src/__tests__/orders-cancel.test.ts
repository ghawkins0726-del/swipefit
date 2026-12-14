import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, db, expireCheckout } = vi.hoisted(() => ({
  authMock: vi.fn(),
  db: {
    getOrderById: vi.fn(),
    cancelPendingOrder: vi.fn(),
  },
  expireCheckout: {
    expireCheckoutSession: vi.fn(),
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));
vi.mock('@/lib/expire-checkout', () => expireCheckout);

import { POST } from '@/app/api/orders/cancel/route';
import { NextRequest } from 'next/server';

const order = {
  id: 'o1', buyerId: 'buyer1', sellerId: 'seller1', itemId: 'i1',
  amount: 85, status: 'pending_payment' as const,
  stripeSessionId: 'cs_123',
  createdAt: Date.now(), updatedAt: Date.now(),
};

function post(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/orders/cancel', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ userId: 'buyer1' });
  db.getOrderById.mockResolvedValue({ ...order });
  db.cancelPendingOrder.mockResolvedValue(true);
  expireCheckout.expireCheckoutSession.mockResolvedValue('expired');
});

describe('POST /api/orders/cancel - validation', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(401);
  });

  it('400 when orderId is missing', async () => {
    expect((await POST(post({}))).status).toBe(400);
  });

  it('400 on malformed JSON', async () => {
    expect((await POST(post(null, '{nope'))).status).toBe(400);
  });

  it('404 when order does not exist', async () => {
    db.getOrderById.mockResolvedValue(null);
    expect((await POST(post({ orderId: 'nope' }))).status).toBe(404);
  });

  it('404 when order belongs to another buyer (no probing)', async () => {
    authMock.mockResolvedValue({ userId: 'stranger' });
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(404);
    expect(db.cancelPendingOrder).not.toHaveBeenCalled();
  });

  it('409 when order is not pending_payment', async () => {
    db.getOrderById.mockResolvedValue({ ...order, status: 'processing' });
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(409);
    expect(expireCheckout.expireCheckoutSession).not.toHaveBeenCalled();
  });
});

describe('POST /api/orders/cancel - Stripe session handling', () => {
  it('expires the checkout session before cancelling', async () => {
    const res = await POST(post({ orderId: 'o1' }));
    expect(res.status).toBe(200);
    expect(expireCheckout.expireCheckoutSession).toHaveBeenCalledWith('cs_123');
    expect(db.cancelPendingOrder).toHaveBeenCalledWith('o1');
  });

  it('409 when the session was already paid', async () => {
    expireCheckout.expireCheckoutSession.mockResolvedValue('paid');
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(409);
    expect(db.cancelPendingOrder).not.toHaveBeenCalled();
  });

  it('500 when session expiration throws', async () => {
    expireCheckout.expireCheckoutSession.mockRejectedValue(new Error('Stripe down'));
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(500);
    expect(db.cancelPendingOrder).not.toHaveBeenCalled();
  });

  it('skips session expiration when no stripeSessionId', async () => {
    db.getOrderById.mockResolvedValue({ ...order, stripeSessionId: undefined });
    const res = await POST(post({ orderId: 'o1' }));
    expect(res.status).toBe(200);
    expect(expireCheckout.expireCheckoutSession).not.toHaveBeenCalled();
    expect(db.cancelPendingOrder).toHaveBeenCalledWith('o1');
  });
});

describe('POST /api/orders/cancel - success', () => {
  it('returns { cancelled: true } when SQL guard succeeds', async () => {
    const res = await POST(post({ orderId: 'o1' }));
    const body = await res.json();
    expect(body.cancelled).toBe(true);
  });

  it('returns { cancelled: false } when SQL guard detects concurrent update', async () => {
    db.cancelPendingOrder.mockResolvedValue(false);
    const res = await POST(post({ orderId: 'o1' }));
    const body = await res.json();
    expect(body.cancelled).toBe(false);
  });
});
