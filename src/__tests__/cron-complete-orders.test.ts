import { describe, it, expect, vi, beforeEach } from 'vitest';

const { cronAuth, db } = vi.hoisted(() => ({
  cronAuth: { isCronRequest: vi.fn() },
  db: { completeExpiredDeliveredOrders: vi.fn() },
}));
vi.mock('@/lib/admin-auth', () => ({ ...cronAuth, isAdminRequest: vi.fn() }));
vi.mock('@/lib/db', () => db);

import { GET } from '@/app/api/cron/complete-orders/route';
import { NextRequest } from 'next/server';

function req() {
  return new NextRequest('http://localhost/api/cron/complete-orders', {
    method: 'GET',
    headers: { authorization: 'Bearer test_cron_secret' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  cronAuth.isCronRequest.mockReturnValue(true);
  db.completeExpiredDeliveredOrders.mockResolvedValue(0);
});

describe('GET /api/cron/complete-orders', () => {
  it('403 when cron secret is missing', async () => {
    cronAuth.isCronRequest.mockReturnValue(false);
    expect((await GET(req())).status).toBe(403);
    expect(db.completeExpiredDeliveredOrders).not.toHaveBeenCalled();
  });

  it('200 with count of completed orders', async () => {
    db.completeExpiredDeliveredOrders.mockResolvedValue(5);
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.completed).toBe(5);
  });

  it('passes REFUND_WINDOW_MS (48h) to the query', async () => {
    await GET(req());
    expect(db.completeExpiredDeliveredOrders).toHaveBeenCalledWith(48 * 60 * 60 * 1000);
  });

  it('200 with zero when no orders are eligible', async () => {
    const body = await (await GET(req())).json();
    expect(body.completed).toBe(0);
  });
});
