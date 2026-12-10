import { NextRequest, NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { v4 as uuid } from 'uuid';
import { getItems, recordSwipe, saveUserPreferences } from '@/lib/db';
import { Item } from '@/lib/types';

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  const body = await parseJson<Record<string, unknown>>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { styles, categories, budget, gender, topSizes, bottomSizes, shoeSizes } = body as {
    styles?: string[]; categories?: string[]; budget?: string | number; gender?: string;
    topSizes?: string[]; bottomSizes?: string[]; shoeSizes?: string[];
  };

  // Persist preferences FIRST: the row doubles as the "has onboarded" marker (B-04), so it must
  // exist before the client navigates to /feed, and must not depend on the slower swipe loop below.
  await saveUserPreferences({
    userId,
    gender: gender ?? 'all',
    topSizes: topSizes ?? [],
    bottomSizes: bottomSizes ?? [],
    shoeSizes: shoeSizes ?? [],
    styles: styles ?? [],
    categories: categories ?? [],
    budgetTier: budget !== undefined ? parseInt(String(budget), 10) || 1 : 1,
    updatedAt: Date.now(),
  });

  // Per-category size filter (B-02): each list only constrains its own categories.
  // No excludeIds: onboarding users have no swipe history yet.
  const asList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const allItems = await getItems(50, 0, [], {
    top: asList(topSizes), bottom: asList(bottomSizes), shoe: asList(shoeSizes),
  });
  const now = Date.now();

  const scored = allItems.map(item => {
    let score = 0;
    const styleMatches = item.styles.filter(s => styles?.includes(s)).length;
    score += styleMatches * 3;
    if (categories?.includes(item.category)) score += 2;
    if (categories?.includes(item.subcategory)) score += 1;
    if (budget !== undefined) score += Math.max(0, 3 - Math.abs(item.priceRange - (parseInt(String(budget), 10) || 0)));
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const total = allItems.length;
  const superCount = Math.max(1, Math.floor(total * 0.05));
  const likeCount = Math.max(3, Math.floor(total * 0.15));

  const toSwipe: { item: Item; action: 'superlike' | 'like' }[] = [
    ...scored.slice(0, superCount).map(s => ({ item: s.item, action: 'superlike' as const })),
    ...scored.slice(superCount, superCount + likeCount).map(s => ({ item: s.item, action: 'like' as const })),
  ];

  for (const { item, action } of toSwipe) {
    await recordSwipe({ id: uuid(), userId, itemId: item.id, action, timestamp: now - Math.random() * 86400000 });
  }

  return NextResponse.json({ bootstrapped: toSwipe.length });
});
