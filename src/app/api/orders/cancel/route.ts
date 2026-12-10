import { NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { getOrderById, cancelPendingOrder } from '@/lib/db';
import { expireCheckoutSession } from '@/lib/expire-checkout';

/**
 * POST /api/orders/cancel { orderId } (S-R09)
 * Buyer cancels their own unpaid order: expire the Stripe Checkout session
 * (if recorded), cancel the order and relist the item / resell listing.
 */
export const POST = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ orderId?: string }>(req);
  if (!body?.orderId || typeof body.orderId !== 'string') return apiError.badRequest('Missing orderId');

  const order = await getOrderById(body.orderId);
  // Same response for "not yours" and "missing" so order ids can't be probed.
  if (!order || order.buyerId !== userId) return apiError.notFound('Order not found');
  if (order.status !== 'pending_payment') {
    return apiError.conflict('Only unpaid orders can be cancelled');
  }

  if (order.stripeSessionId) {
    let outcome: 'expired' | 'paid';
    try {
      outcome = await expireCheckoutSession(order.stripeSessionId);
    } catch (err) {
      console.error('[orders/cancel] could not expire session', order.id, err);
      return apiError.server('Could not cancel right now. Try again in a moment.');
    }
    if (outcome === 'paid') {
      return apiError.conflict('This order has already been paid');
    }
  }

  const cancelled = await cancelPendingOrder(order.id);
  // false = the order advanced between our read and the write (payment landed or webhook already released it)
  return NextResponse.json({ cancelled });
});
