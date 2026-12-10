import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { v4 as uuid } from 'uuid';
import {
  getOrderById,
  createResellListingWithHistory,
  getResellListings,
} from '@/lib/db';
import { parseMoney, isOneOf, imageList, isUniqueViolation, CONDITIONS } from '@/lib/validate';
import { ResellListing, ResellPriceHistory } from '@/lib/db-types';

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  const { orderId, condition } = body;
  const parsedPrice = parseMoney(body.price);
  if (typeof orderId !== 'string' || !orderId || !isOneOf(condition, CONDITIONS) || parsedPrice == null) {
    return NextResponse.json({ error: 'Invalid or missing fields' }, { status: 400 });
  }
  const images = imageList(body.images);
  if (!images) return NextResponse.json({ error: 'Invalid images' }, { status: 400 });

  // Validate user owns the order
  const order = await getOrderById(orderId);
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  if (order.buyerId !== userId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // Check order status is valid for reselling
  if (order.status !== 'delivered') {
    return NextResponse.json({ error: 'You can resell after the order is delivered' }, { status: 409 });
  }

  // Check no active resell listing exists for this order
  const existingListings = await getResellListings(order.itemId);
  const alreadyListed = existingListings.some(l => l.originalOrderId === orderId);
  if (alreadyListed) {
    return NextResponse.json({ error: 'An active resell listing already exists for this order' }, { status: 409 });
  }

  const now = Date.now();
  const listing: ResellListing = {
    id: uuid(),
    originalOrderId: orderId,
    sellerUserId: userId,
    itemId: order.itemId,
    condition,
    price: parsedPrice,
    images,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  const historyEntry: ResellPriceHistory = {
    id: uuid(),
    itemId: order.itemId,
    orderId,
    sellerUserId: userId,
    price: listing.price,
    condition: listing.condition,
    createdAt: now,
  };

  try {
    await createResellListingWithHistory(listing, historyEntry);
  } catch (err) {
    // idx_resell_one_live_per_order: one live listing per order
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: 'A resell listing already exists for this order' }, { status: 409 });
    }
    throw err;
  }

  return NextResponse.json({ listing });
}
