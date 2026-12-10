import { NextResponse } from 'next/server';
import { strList } from '@/lib/validate';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import {
  getOrCreateUser, getLikedItems, getNotifications, markAllRead, updateUser,
  getSellerItems, getOrderCount, getFollowCounts, getSellerRating,
  getPreferredSizes, savePreferredSizes, togglePrivacy, hasUserPreferences,
} from '@/lib/db';

export const GET = withAuth(async (_req, { userId, getDisplayName, getImageUrl }) => {
  try {
    // Sync Clerk name into our DB on first load
    const displayName = await getDisplayName('SwipeFit User');

    const [user, liked, listings, notifications, purchaseCount, follow, rating, preferredSizes, onboarded] =
      await Promise.all([
        getOrCreateUser(userId, displayName),
        getLikedItems(userId),
        getSellerItems(userId),
        getNotifications(userId),
        getOrderCount(userId, 'buyer'),
        getFollowCounts(userId),
        getSellerRating(userId),
        getPreferredSizes(userId),
        hasUserPreferences(userId),
      ]);

    // Keep our copy of the avatar fresh (replaces the per-read Clerk call on /api/users/[id], S-11).
    const imageUrl = await getImageUrl().catch(() => null);
    if (imageUrl && imageUrl !== user.avatar) {
      await updateUser(userId, { avatar: imageUrl });
      user.avatar = imageUrl;
    }

    const unreadCount = notifications.filter(n => !n.read).length;

    return NextResponse.json({
      user: { ...user, preferredSizes },
      liked,
      listings,
      notifications,
      unreadCount,
      onboarded,
      purchaseCount,
      followers: follow.followers,
      following: follow.following,
      ratingAverage: rating.average,
      ratingCount: rating.count,
    });
  } catch (err) {
    console.error('Profile GET error:', err);
    return apiError.server();
  }
});

/**
 * PATCH /api/profile — notifications read flag, preferred sizes and profile privacy (isPrivate).
 * Name/bio/avatar go through /api/profile/update, which validates them (S-13).
 */
export const PATCH = withAuth(async (req, { userId }) => {
  const body = await parseJson<{
    markNotificationsRead?: boolean;
    preferredSizes?: unknown;
    isPrivate?: unknown;
  }>(req);
  if (!body) return apiError.badRequest('Invalid body');

  const { markNotificationsRead, preferredSizes, isPrivate } = body;
  if (isPrivate !== undefined && typeof isPrivate !== 'boolean') return apiError.badRequest('Invalid isPrivate');
  let sizes: string[] | undefined;
  if (preferredSizes !== undefined) {
    const parsed = strList(preferredSizes, 30, 8);
    if (!parsed) return apiError.badRequest('Invalid preferredSizes');
    sizes = parsed;
  }
  if (markNotificationsRead) await markAllRead(userId);
  if (sizes !== undefined) await savePreferredSizes(userId, sizes);
  if (typeof isPrivate === 'boolean') await togglePrivacy(userId, isPrivate);
  return NextResponse.json({ ok: true });
});
