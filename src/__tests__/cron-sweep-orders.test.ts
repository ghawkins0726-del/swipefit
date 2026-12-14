import { describe, it, expect, vi, beforeEach } from 'vitest';

const { cronAuth, db, expireCheckout } = vi.hoisted(() => ({
  cronAuth: { isCronRequest: vi.fn() },
  db: {
    getStalePendingOrders: vi.fn(),
    cancelPendingOrder: vi.fn(),
  },
  expireCheckout: {
    expireCheckoutSession: vi.fn(),
  },
}));
vi.mock('@/lib/admin-auth', () => ({ ...cronAuth, isAdminRequest: vi.fn() }));
vi.mock('@/lib/db', () => db);
vi.mock('@/lib/expire-checkout', () => expireCheckout);

import { GET } from '@/app/api/cron/sweep-orders/route';
import { NextRequest } from 'next/server';

function req() {
  return new NextRequest('http://localhost/api/cron/sweep-orders', {
    method: 'GET',
    headers: { authorization: 'Bearer test_cron_secret' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  cronAuth.isCronRequest.mockReturnValue(true);
  db.getStalePendingOrders.mockResolvedValue([]);
  db.cancelPendingOrder.mockResolvedValue(true);
  expireCheckout.expireCheckoutSession.mockResolvedValue('expired');
});

describe('GET /api/cron/sweep-orders - auth', () => {
  it('403 when cron secret is missing or wrong', async () => {
    cronAuth.isCronRequest.mockReturnValue(false);
    expect((await GET(req())).status).toBe(403);
    expect(db.getStalePendingOrders).not.toHaveBeenCalled();
  });
});

describe('GET /api/cron/sweep-orders - sweep logic', () => {
  it('returns zeroes when no stale orders exist', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ found: 0, cancelled: 0, skippedPaid: 0, failed: 0 });
  });

  it('cancels stale orders without a checkout session', async () => {
    db.getStalePendingOrders.mockResolvedValue([
      { id: 'o1', stripeSessionId: null },
      { id: 'o2', stripeSessionId: null },
    ]);
    const res = await GET(req());
    const body = await res.json();
    expect(body).toEqual({ found: 2, cancelled: 2, skippedPaid: 0, failed: 0 });
    expect(expireCheckout.expireCheckoutSession).not.toHaveBeenCalled();
    expect(db.cancelPendingOrder).toHaveBeenCalledTimes(2);
  });

  it('expires checkout session before cancelling', async () => {
    db.getStalePendingOrders.mockResolvedValue([{ id: 'o1', stripeSessionId: 'cs_1' }]);
    const res = await GET(req());
    const body = await res.json();
    expect(body.cancelled).toBe(1);
    expect(expireCheckout.expireCheckoutSession).toHaveBeenCalledWith('cs_1');
    expect(db.cancelPendingOrder).toHaveBeenCalledWith('o1');
  });

  it('skips orders whose checkout was already paid', async () => {
    db.getStalePendingOrders.mockResolvedValue([{ id: 'o1', stripeSessionId: 'cs_1' }]);
    expireCheckout.expireCheckoutSession.mockResolvedValue('paid');
    const res = await GET(req());
    const body = await res.json();
    expect(body).toEqual({ found: 1, cancelled: 0, skippedPaid: 1, failed: 0 });
    expect(db.cancelPendingOrder).not.toHaveBeenCalled();
  });

  it('counts failures without crashing the loop', async () => {
    db.getStalePendingOrders.mockResolvedValue([
      { id: 'o1', stripeSessionId: null },
      { id: 'o2', stripeSessionId: null },
      { id: 'o3', stripeSessionId: null },
    ]);
    db.cancelPendingOrder
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('DB timeout'))
      .mockResolvedValueOnce(true);
    const res = await GET(req());
    const body = await res.json();
    expect(body).toEqual({ found: 3, cancelled: 2, skippedPaid: 0, failed: 1 });
  });

  it('passes STALE_AFTER_MS (45 min) to the query', async () => {
    await GET(req());
    expect(db.getStalePendingOrders).toHaveBeenCalledWith(45 * 60 * 1000);
  });

  it('handles mixed results: some cancelled, some paid, some failed', async () => {
    db.getStalePendingOrders.mockResolvedValue([
      { id: 'o1', stripeSessionId: 'cs_1' },
      { id: 'o2', stripeSessionId: 'cs_2' },
      { id: 'o3', stripeSessionId: null },
    ]);
    expireCheckout.expireCheckoutSession
      .mockResolvedValueOnce('expired')
      .mockResolvedValueOnce('paid');
    db.cancelPendingOrder
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);

    const body = await (await GET(req())).json();
    expect(body).toEqual({ found: 3, cancelled: 2, skippedPaid: 1, failed: 0 });
  });
});
