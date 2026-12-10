import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { v4 as uuid } from 'uuid';
import { getStripe } from '@/lib/stripe';
import {
  getOrderById, getOrdersByStatus, markOrderRefunded, denyOrderRefund,
  relistItemAfterRefund, createNotification, getItemById, setOrderPaymentIntent,
} from '@/lib/db';
import { isAdminRequest } from '@/lib/admin-auth';

/**
 * Admin refund endpoint (S-R12). Guarded by the x-admin-secret header.
 *
 * GET  -> orders awaiting a decision (status = refund_requested).
 * POST { orderId, action?: 'refund' | 'deny', relist?: boolean, paymentIntentId?: string }
 *   refund (default): refunds the buyer in full, reverses the seller transfer and
 *     refunds the application fee, then sets the order to `refunded`.
 *   deny: refund_requested -> completed.
 *
 * Refundable from: processing, shipped, delivered, refund_requested. `completed`
 * orders are refused (the payout window has closed; handle those in Stripe by hand).
 * Orders paid before the webhook started recording the PaymentIntent need
 * `paymentIntentId` supplied in the body.
 */
export async function GET(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return NextResponse.json(await getOrdersByStatus('refund_requested'));
}

export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  let body: { orderId?: unknown; action?: unknown; relist?: unknown; paymentIntentId?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid body' }, { status: 400 }); }
  if (typeof body.orderId !== 'string') return NextResponse.json({ error: 'Missing orderId' }, { status: 400 });
  const action = body.action === 'deny' ? 'deny' : 'refund';

  const order = await getOrderById(body.orderId);
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });

  if (action === 'deny') {
    const ok = await denyOrderRefund(order.id);
    return ok
      ? NextResponse.json({ ok: true, status: 'completed' })
      : NextResponse.json({ error: 'Order is not awaiting a refund decision' }, { status: 409 });
  }

  if (!['processing', 'shipped', 'delivered', 'refund_requested'].includes(order.status)) {
    return NextResponse.json({ error: `Order in status '${order.status}' cannot be refunded here` }, { status: 409 });
  }

  const paymentIntentId = order.stripePaymentIntentId
    ?? (typeof body.paymentIntentId === 'string' && body.paymentIntentId.startsWith('pi_') ? body.paymentIntentId : null);
  if (!paymentIntentId) {
    return NextResponse.json(
      { error: 'No PaymentIntent recorded for this order; pass paymentIntentId from the Stripe dashboard' },
      { status: 422 },
    );
  }

  try {
    // Idempotency key makes a retry after a timeout safe: Stripe returns the first result.
    await getStripe().refunds.create(
      { payment_intent: paymentIntentId, reverse_transfer: true, refund_application_fee: true },
      { idempotencyKey: `order_refund_${order.id}` },
    );
  } catch (err) {
    console.error('Admin refund failed:', err);
    const msg = err instanceof Stripe.errors.StripeError ? err.message : 'Refund failed';
    return NextResponse.json({ error: msg }, { status: 502 });
  }

  // The money has moved. Record it even if the status was changed concurrently.
  if (!order.stripePaymentIntentId) await setOrderPaymentIntent(order.id, paymentIntentId).catch(() => {});
  const updated = await markOrderRefunded(order.id);
  if (body.relist === true) await relistItemAfterRefund(order.itemId);

  const item = await getItemById(order.itemId);
  const now = Date.now();
  await Promise.all([
    createNotification({
      id: `notif_${uuid()}`, userId: order.buyerId, type: 'order',
      title: `Refund issued for ${item?.title ?? 'your order'}`,
      body: 'Your payment is being returned to your original payment method.',
      payload: JSON.stringify({ orderId: order.id, itemId: order.itemId }), createdAt: now,
    }),
    createNotification({
      id: `notif_${uuid()}`, userId: order.sellerId, type: 'order',
      title: `Order refunded: ${item?.title ?? 'item'}`,
      body: 'This order was refunded to the buyer and the payout was reversed.',
      payload: JSON.stringify({ orderId: order.id, itemId: order.itemId }), createdAt: now,
    }),
  ]).catch(err => console.error('refund notifications failed:', err));

  return NextResponse.json({ ok: true, status: 'refunded', statusUpdated: updated });
}
