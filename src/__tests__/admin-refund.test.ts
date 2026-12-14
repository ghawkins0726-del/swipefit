import { describe, it, expect, vi, beforeEach } from 'vitest';

const { adminAuth, db, stripeMock } = vi.hoisted(() => ({
  adminAuth: { isAdminRequest: vi.fn() },
  db: {
    getOrderById: vi.fn(),
    getOrdersByStatus: vi.fn(),
    markOrderRefunded: vi.fn(),
    denyOrderRefund: vi.fn(),
    relistItemAfterRefund: vi.fn(),
    createNotification: vi.fn(),
    getItemById: vi.fn(),
    setOrderPaymentIntent: vi.fn(),
  },
  stripeMock: {
    refunds: { create: vi.fn() },
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn(), currentUser: vi.fn() }));
vi.mock('@/lib/admin-auth', () => adminAuth);
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));
vi.mock('@/lib/stripe', () => ({ getStripe: () => stripeMock }));

import { GET, POST } from '@/app/api/admin/refund/route';
import { NextRequest } from 'next/server';

const order = {
  id: 'o1', buyerId: 'buyer1', sellerId: 'seller1', itemId: 'i1',
  amount: 85, status: 'refund_requested' as const,
  stripePaymentIntentId: 'pi_123',
  createdAt: Date.now(), updatedAt: Date.now(),
};

function get() {
  return new NextRequest('http://localhost/api/admin/refund', {
    method: 'GET',
    headers: { 'x-admin-secret': 'test' },
  });
}

function post(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/admin/refund', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'x-admin-secret': 'test' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  adminAuth.isAdminRequest.mockReturnValue(true);
  db.getOrderById.mockResolvedValue({ ...order });
  db.markOrderRefunded.mockResolvedValue(true);
  db.denyOrderRefund.mockResolvedValue(true);
  db.getItemById.mockResolvedValue({ title: 'Jacket' });
  db.createNotification.mockResolvedValue(undefined);
  db.setOrderPaymentIntent.mockResolvedValue(undefined);
  stripeMock.refunds.create.mockResolvedValue({ id: 're_1' });
});

describe('GET /api/admin/refund', () => {
  it('403 when not admin', async () => {
    adminAuth.isAdminRequest.mockReturnValue(false);
    expect((await GET(get())).status).toBe(403);
  });

  it('200 returns orders with refund_requested status', async () => {
    db.getOrdersByStatus.mockResolvedValue([order]);
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(db.getOrdersByStatus).toHaveBeenCalledWith('refund_requested');
  });
});

describe('POST /api/admin/refund - auth and validation', () => {
  it('403 when not admin', async () => {
    adminAuth.isAdminRequest.mockReturnValue(false);
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(403);
  });

  it('400 on malformed JSON', async () => {
    expect((await POST(post(null, '{nope'))).status).toBe(400);
  });

  it('400 when orderId is missing', async () => {
    expect((await POST(post({}))).status).toBe(400);
  });

  it('404 when order does not exist', async () => {
    db.getOrderById.mockResolvedValue(null);
    expect((await POST(post({ orderId: 'nope' }))).status).toBe(404);
  });
});

describe('POST /api/admin/refund - deny action', () => {
  it('200 and transitions refund_requested -> completed', async () => {
    const res = await POST(post({ orderId: 'o1', action: 'deny' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('completed');
    expect(db.denyOrderRefund).toHaveBeenCalledWith('o1');
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it('409 when order is not awaiting a refund decision', async () => {
    db.denyOrderRefund.mockResolvedValue(false);
    expect((await POST(post({ orderId: 'o1', action: 'deny' }))).status).toBe(409);
  });
});

describe('POST /api/admin/refund - refund action', () => {
  it.each(['completed', 'cancelled', 'pending_payment'])('409 for order in status %s', async (status) => {
    db.getOrderById.mockResolvedValue({ ...order, status });
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(409);
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  it.each(['processing', 'shipped', 'delivered', 'refund_requested'])('allows refund for status %s', async (status) => {
    db.getOrderById.mockResolvedValue({ ...order, status });
    const res = await POST(post({ orderId: 'o1' }));
    expect(res.status).toBe(200);
  });

  it('422 when no PaymentIntent recorded and none supplied', async () => {
    db.getOrderById.mockResolvedValue({ ...order, stripePaymentIntentId: null });
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(422);
  });

  it('accepts a manually supplied paymentIntentId', async () => {
    db.getOrderById.mockResolvedValue({ ...order, stripePaymentIntentId: null });
    const res = await POST(post({ orderId: 'o1', paymentIntentId: 'pi_manual' }));
    expect(res.status).toBe(200);
    expect(stripeMock.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_manual' }),
      expect.any(Object),
    );
  });

  it('rejects a paymentIntentId that does not start with pi_', async () => {
    db.getOrderById.mockResolvedValue({ ...order, stripePaymentIntentId: null });
    const res = await POST(post({ orderId: 'o1', paymentIntentId: 'ch_123' }));
    expect(res.status).toBe(422);
  });

  it('calls Stripe refund with reverse_transfer and refund_application_fee', async () => {
    await POST(post({ orderId: 'o1' }));
    expect(stripeMock.refunds.create).toHaveBeenCalledWith(
      { payment_intent: 'pi_123', reverse_transfer: true, refund_application_fee: true },
      { idempotencyKey: 'order_refund_o1' },
    );
  });

  it('502 when Stripe refund fails', async () => {
    stripeMock.refunds.create.mockRejectedValue(new Error('card_expired'));
    expect((await POST(post({ orderId: 'o1' }))).status).toBe(502);
    expect(db.markOrderRefunded).not.toHaveBeenCalled();
  });

  it('200 success: marks refunded, notifies both parties', async () => {
    const res = await POST(post({ orderId: 'o1' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.status).toBe('refunded');

    expect(db.markOrderRefunded).toHaveBeenCalledWith('o1');
    expect(db.createNotification).toHaveBeenCalledTimes(2);
    const recipients = db.createNotification.mock.calls.map((c: unknown[]) => (c[0] as { userId: string }).userId);
    expect(recipients).toContain('buyer1');
    expect(recipients).toContain('seller1');
  });

  it('relists item when relist=true', async () => {
    await POST(post({ orderId: 'o1', relist: true }));
    expect(db.relistItemAfterRefund).toHaveBeenCalledWith('i1');
  });

  it('does not relist when relist is not true', async () => {
    await POST(post({ orderId: 'o1' }));
    expect(db.relistItemAfterRefund).not.toHaveBeenCalled();
  });
});
