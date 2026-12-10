import { NextRequest, NextResponse } from 'next/server';
import { completeExpiredDeliveredOrders } from '@/lib/db';
import { REFUND_WINDOW_MS } from '@/lib/order-policy';
import { isCronRequest } from '@/lib/admin-auth';

/**
 * GET /api/cron/complete-orders (Vercel Cron): delivered -> completed once the
 * 48h refund window has passed with no request (S-R12). Requires CRON_SECRET;
 * fails closed if it is not set.
 */
export async function GET(req: NextRequest) {
  if (!isCronRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const completed = await completeExpiredDeliveredOrders(REFUND_WINDOW_MS);
  return NextResponse.json({ completed });
}
