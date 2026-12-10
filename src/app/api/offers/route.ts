import { NextRequest, NextResponse } from 'next/server';
import { auth, currentUser } from '@clerk/nextjs/server';
import { checkRateLimit, offersLimiter } from '@/lib/ratelimit';
import { v4 as uuid } from 'uuid';
import {
  createOffer, getOffersByUser, getOfferById,
  updateOfferStatus, getItemById, createNotification, sendMessage,
} from '@/lib/db';
import { parseMoney, isOneOf, optStr, isUniqueViolation } from '@/lib/validate';

export async function POST(req: NextRequest) {
  const { userId: buyerId } = await auth();
  if (!buyerId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const limited = await checkRateLimit(offersLimiter, buyerId);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  const { itemId, amount, message: rawMessage } = body as Record<string, unknown>;
  if (typeof itemId !== 'string' || !itemId) return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  const parsedAmount = parseMoney(amount);
  if (parsedAmount == null) return NextResponse.json({ error: 'Invalid offer amount' }, { status: 400 });
  const message = optStr(rawMessage, 500);
  if (message == null) return NextResponse.json({ error: 'Message too long (max 500 chars)' }, { status: 400 });

  const item = await getItemById(itemId);
  if (!item) return NextResponse.json({ error: 'Item not found' }, { status: 404 });
  if (item.sold) return NextResponse.json({ error: 'This item has already sold' }, { status: 409 });
  if (item.sellerId === buyerId) return NextResponse.json({ error: 'Cannot offer on your own item' }, { status: 400 });

  const clerkUser = await currentUser();
  const buyerName = clerkUser?.username
    || `${clerkUser?.firstName ?? ''} ${clerkUser?.lastName ?? ''}`.trim()
    || 'SwipeFit User';

  const now = Date.now();
  const offerId = uuid();

  try {
    await createOffer({
      id: offerId,
      buyerId,
      sellerId: item.sellerId,
      itemId,
      amount: parsedAmount,
      message,
      status: 'pending',
      createdAt: now,
    });
  } catch (err) {
    // Partial unique index: one live offer per buyer per item.
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: 'You already have an open offer on this item' }, { status: 409 });
    }
    throw err;
  }

  // Auto-send a message to open the conversation thread
  const autoText = message
    ? `I would like to purchase "${item.title}" for $${parsedAmount}. ${message}`
    : `I would like to purchase "${item.title}" for $${parsedAmount}.`;

  await sendMessage({
    id: uuid(),
    senderId: buyerId,
    senderName: buyerName,
    receiverId: item.sellerId,
    itemId,
    text: autoText,
    read: false,
    createdAt: now,
    replyToId: null,
    replyToText: null,
    replyToSender: null,
    reactions: {},
  });

  // Notify seller of new offer
  await createNotification({
    id: `notif_${now}_${uuid().slice(0, 8)}`,
    userId: item.sellerId,
    type: 'offer_received',
    title: `New offer on "${item.title}"`,
    body: `${buyerName} offered $${parsedAmount}`,
    payload: JSON.stringify({ offerId, itemId, buyerId, amount: parsedAmount }),
    createdAt: now,
  });

  return NextResponse.json({ ok: true });
}

export async function GET(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const role = searchParams.get('role') === 'seller' ? 'seller' : 'buyer';
  return NextResponse.json(await getOffersByUser(userId, role));
}

export async function PATCH(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  const { offerId, status, counterAmount: rawCounter } = body as Record<string, unknown>;
  if (typeof offerId !== 'string' || !offerId) return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
  if (!isOneOf(status, ['accepted', 'declined', 'countered'] as const)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
  }
  const counterAmount = status === 'countered' ? parseMoney(rawCounter) : null;
  if (status === 'countered' && counterAmount == null) {
    return NextResponse.json({ error: 'Invalid counter amount' }, { status: 400 });
  }

  // Verify the acting user is the seller on this offer
  const offer = await getOfferById(offerId);
  if (!offer) return NextResponse.json({ error: 'Offer not found' }, { status: 404 });
  if (offer.sellerId !== userId) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // State machine: only live offers (pending / countered) can move, and never
  // back out of accepted/declined. The UPDATE re-checks this atomically.
  if (offer.status !== 'pending' && offer.status !== 'countered') {
    return NextResponse.json({ error: 'Offer already resolved' }, { status: 409 });
  }
  const moved = await updateOfferStatus(offerId, status, counterAmount ?? undefined);
  if (!moved) return NextResponse.json({ error: 'Offer already resolved' }, { status: 409 });

  // Notify the buyer of the seller's response
  const item = await getItemById(offer.itemId);
  const itemTitle = item?.title ?? 'an item';
  const now = Date.now();

  if (status === 'accepted') {
    await createNotification({
      id: `notif_${now}_${uuid().slice(0, 8)}`,
      userId: offer.buyerId,
      type: 'offer_accepted',
      title: 'Offer accepted! 🎉',
      body: `Your $${offer.amount} offer on "${itemTitle}" was accepted`,
      payload: JSON.stringify({
        offerId,
        itemId: offer.itemId,
        sellerId: userId,
        amount: offer.amount,
        action: 'pay_now',
      }),
      createdAt: now,
    });
  } else if (status === 'countered' && counterAmount != null) {
    await createNotification({
      id: `notif_${now}_${uuid().slice(0, 8)}`,
      userId: offer.buyerId,
      type: 'offer_countered',
      title: 'Counter offer received',
      body: `Seller countered at $${counterAmount} on "${itemTitle}"`,
      payload: JSON.stringify({
        offerId,
        itemId: offer.itemId,
        sellerId: userId,
        originalAmount: offer.amount,
        counterAmount,
        action: 'counter_offer',
      }),
      createdAt: now,
    });
  } else if (status === 'declined') {
    await createNotification({
      id: `notif_${now}_${uuid().slice(0, 8)}`,
      userId: offer.buyerId,
      type: 'offer_declined',
      title: 'Offer declined',
      body: `Your offer on "${itemTitle}" was not accepted`,
      payload: JSON.stringify({ offerId, itemId: offer.itemId }),
      createdAt: now,
    });
  }

  return NextResponse.json({ ok: true });
}
