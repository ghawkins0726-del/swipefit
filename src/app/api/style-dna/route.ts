import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { getUserSwipes, getItemsByIds } from '@/lib/db';
import { computeStyleDna } from '@/lib/styleDna';

export const GET = withAuth(async (_req, { userId }) => {
  const swipes = await getUserSwipes(userId);
  // Look up the swiped items themselves; the newest-500-unsold list drops items that sold or aged out (B-01 / Q-01).
  const swiped = await getItemsByIds(swipes.map(s => s.itemId));
  const itemMap = new Map(swiped.map(i => [i.id, { styles: i.styles, priceRange: i.priceRange }]));
  return NextResponse.json(computeStyleDna(swipes, itemMap));
});
