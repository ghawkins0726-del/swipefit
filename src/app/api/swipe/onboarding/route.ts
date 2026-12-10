import { NextRequest, NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { saveUserPreferences } from '@/lib/db';

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  const body = await parseJson<Record<string, unknown>>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { styles, categories, budget, gender, topSizes, bottomSizes, shoeSizes } = body as {
    styles?: string[]; categories?: string[]; budget?: string | number; gender?: string;
    topSizes?: string[]; bottomSizes?: string[]; shoeSizes?: string[];
  };

  // Persist preferences: the row doubles as the "has onboarded" marker (B-04).
  // The feed uses these preferences for initial ranking until the user builds a
  // taste profile through real swipes. We no longer auto-like items here because
  // that hid the best matches from the feed.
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

  return NextResponse.json({ ok: true });
});
