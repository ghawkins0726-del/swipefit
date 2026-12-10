import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getOrdersByUser, getOrderById, markOrderShipped, markOrderDelivered, getItemById } from '@/lib/db';
import { apiError, parseJson } from '@/lib/api-helpers';

// NOTE: order creation for purchases goes through /api/stripe/item-checkout,
// /api/stripe/resell purchase, and the coin-flip flip route — all of which
// handle payment, offer-aware pricing, and the atomic sold-guard. There is
// deliberately no POST here; a bare createOrder that only knew the list price
// would reject accepted-offer purchases and duplicate authorization logic.

export async function GET(req: NextRequest) {
  // Always require auth — never rely on "secret enough" IDs
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const orderId = searchParams.get('orderId');
  const role = (searchParams.get('role') ?? 'buyer') as 'buyer' | 'seller';

  if (orderId) {
    const order = await getOrderById(orderId);
    if (!order) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    // Only the buyer or seller may view the order
    if (order.buyerId !== userId && order.sellerId !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const item = await getItemById(order.itemId);
    return NextResponse.json({ ...order, item });
  }

  return NextResponse.json(await getOrdersByUser(userId, role));
}

export async function PATCH(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return apiError.unauthorized();

  const body = await parseJson<{ orderId?: unknown; status?: unknown; trackingNumber?: unknown }>(req);
  if (!body) return apiError.badRequest('Invalid JSON');
  const { orderId, status, trackingNumber } = body;
  if (typeof orderId !== 'string' || !orderId) return apiError.badRequest('Missing orderId');

  const order = await getOrderById(orderId);
  if (!order) return apiError.notFound('Order not found');
  if (order.buyerId !== userId && order.sellerId !== userId) return apiError.forbidden();

  // Clients may only perform two transitions, both enforced again in SQL:
  //   seller: processing|shipped -> shipped (with tracking)
  //   buyer:  shipped -> delivered
  // Every other status change (processing, cancelled, ...) is server/webhook only. (S-R01)
  if (typeof trackingNumber === 'string' && trackingNumber.trim()) {
    if (order.sellerId !== userId) return apiError.forbidden('Only the seller can update shipping');
    const t = trackingNumber.trim();
    if (t.length > 64 || !/^[A-Za-z0-9 -]+$/.test(t)) return apiError.badRequest('Invalid tracking number');
    return (await markOrderShipped(orderId, userId, t))
      ? NextResponse.json({ ok: true })
      : apiError.conflict('Order is not awaiting shipment');
  }
  if (status === 'delivered') {
    if (order.buyerId !== userId) return apiError.forbidden('Only the buyer can confirm delivery');
    return (await markOrderDelivered(orderId, userId))
      ? NextResponse.json({ ok: true })
      : apiError.conflict('Order has not shipped');
  }
  return apiError.badRequest('Unsupported update');
}
