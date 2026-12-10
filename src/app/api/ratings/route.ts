import { NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { getOrderById, createOrUpdateRating, getRatingForOrder } from '@/lib/db';

/**
 * POST /api/ratings — submit (or update) a star rating after a purchase.
 *
 * Body: { orderId: string, stars: 1..5, comment?: string }
 * Only the buyer on the order can submit a rating.
 *
 * The rating is keyed by orderId — if you submit again for the same order
 * it overwrites the previous one (lets buyers change their mind).
 */
export const POST = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ orderId?: string; stars?: number; comment?: string }>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { orderId, stars, comment } = body;
  if (typeof orderId !== 'string' || !orderId || !Number.isInteger(stars) || (stars as number) < 1 || (stars as number) > 5) {
    return apiError.badRequest('Bad request — orderId + whole-number stars (1..5) required');
  }
  if (comment !== undefined && comment !== null && (typeof comment !== 'string' || comment.length > 500)) {
    return apiError.badRequest('Comment must be text up to 500 characters');
  }

  const order = await getOrderById(orderId);
  if (!order) return apiError.notFound('Order not found');
  if (order.buyerId !== userId) return apiError.forbidden('Only the buyer can rate this order');
  if (order.status !== 'delivered') {
    return apiError.conflict('You can rate once the order is delivered');
  }

  await createOrUpdateRating(orderId, userId, order.sellerId, stars as number, comment ?? undefined);
  return NextResponse.json({ ok: true, stars });
});

/**
 * GET /api/ratings?orderId=xxx — fetch the existing rating for an order.
 * Used by the rating modal to pre-fill if the buyer is editing.
 */
export const GET = withAuth(async (req, ctx) => {
  const orderId = req.nextUrl.searchParams.get('orderId');
  if (!orderId) return apiError.badRequest('orderId required');

  const order = await getOrderById(orderId);
  if (!order) return apiError.notFound('Order not found');
  if (order.buyerId !== ctx.userId && order.sellerId !== ctx.userId) return apiError.forbidden();

  const rating = await getRatingForOrder(orderId);
  return NextResponse.json(rating ?? null);
});
