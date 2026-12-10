import { NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { getOrderById, requestOrderRefund, createNotification, getItemById } from '@/lib/db';
import { REFUND_WINDOW_MS } from '@/lib/order-policy';
import { v4 as uuid } from 'uuid';

/**
 * POST /api/orders/refund-request  { orderId, reason }
 * Buyer-only. Allowed only while the order is `delivered` and within 48h of the
 * delivery confirmation (S-R12). An admin then resolves it via /api/admin/refund.
 */
export const POST = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ orderId?: unknown; reason?: unknown }>(req);
  if (!body || typeof body.orderId !== 'string') return apiError.badRequest('Missing orderId');
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < 5 || reason.length > 500) return apiError.badRequest('Reason must be 5-500 characters');

  const order = await getOrderById(body.orderId);
  if (!order) return apiError.notFound('Order not found');
  if (order.buyerId !== userId) return apiError.forbidden('Only the buyer can request a refund');

  const ok = await requestOrderRefund(order.id, userId, reason, REFUND_WINDOW_MS);
  if (!ok) {
    return apiError.conflict('Refunds can only be requested within 48 hours of confirming delivery');
  }

  const item = await getItemById(order.itemId);
  await createNotification({
    id: `notif_${uuid()}`,
    userId: order.sellerId,
    type: 'order',
    title: `Refund requested for ${item?.title ?? 'an order'}`,
    body: 'The buyer asked for a refund within the 48-hour window. Wove will review it.',
    payload: JSON.stringify({ orderId: order.id, itemId: order.itemId }),
    createdAt: Date.now(),
  }).catch(err => console.error('refund-request notification failed:', err));

  return NextResponse.json({ ok: true });
});
