import { NextRequest, NextResponse } from 'next/server';
import { getStalePendingOrders, cancelPendingOrder } from '@/lib/db';
import { expireCheckoutSession } from '@/lib/expire-checkout';
import { isCronRequest } from '@/lib/admin-auth';

/** Stripe sessions live 30 min; anything pending after 45 min is stale (S-R09). */
const STALE_AFTER_MS = 45 * 60 * 1000;

/**
 * GET /api/cron/sweep-orders (Vercel Cron, every 15 min): release reservations
 * whose checkout was abandoned and whose expiry webhook never arrived, or whose
 * handler crashed between reserving and creating the Stripe session.
 * Requires CRON_SECRET; fails closed if unset.
 */
export async function GET(req: NextRequest) {
  if (!isCronRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const stale = await getStalePendingOrders(STALE_AFTER_MS);
  let cancelled = 0, skippedPaid = 0, failed = 0;

  for (const o of stale) {
    try {
      if (o.stripeSessionId) {
        const outcome = await expireCheckoutSession(o.stripeSessionId);
        if (outcome === 'paid') { skippedPaid++; continue; } // webhook will advance it
      }
      if (await cancelPendingOrder(o.id)) cancelled++;
    } catch (err) {
      failed++;
      console.error('[sweep-orders] failed for order', o.id, err);
    }
  }

  return NextResponse.json({ found: stale.length, cancelled, skippedPaid, failed });
}
