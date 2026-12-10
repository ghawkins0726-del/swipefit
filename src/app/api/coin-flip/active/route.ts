import { coinFlipGate } from '@/lib/feature-flags';
import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { getActiveCoinFlipForItem } from '@/lib/db-coin-flip';

export const GET = coinFlipGate(withAuth(async (req: NextRequest, { userId }) => {
  const itemId = req.nextUrl.searchParams.get('itemId');
  if (!itemId) return NextResponse.json({ error: 'Missing itemId' }, { status: 400 });

  const offer = await getActiveCoinFlipForItem(itemId, userId);
  if (!offer) return NextResponse.json({ offer: null });

  return NextResponse.json({
    offer: {
      id: offer.id,
      status: offer.status,
      buyerId: offer.buyerId,
      sellerId: offer.sellerId,
      itemId: offer.itemId,
      itemPrice: offer.itemPrice,
      winAmount: offer.winAmount,
      lossAmount: offer.lossAmount,
      flipResult: offer.flipResult,
      expiresAt: offer.expiresAt,
    },
  });
}));
