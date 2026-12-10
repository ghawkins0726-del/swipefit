import { NextResponse } from 'next/server';
import { withOptionalAuthParams } from '@/lib/api-helpers';
import { getUserById, getFollowCounts, isFollowing, getSellerRating, getSellerItems } from '@/lib/db';

/**
 * Public, auth-aware user lookup (S-R14). Anyone may call it.
 *
 * Public profile, or viewer is the owner / a follower: full profile.
 * Private profile and viewer is not following: limited view only (name, avatar,
 * isPrivate, follower/following counts, viewerFollows). Bio, likes and rating are withheld.
 *
 * Active listings (?listings=1) are always returned: listed items are public even for
 * private sellers.
 */
export const GET = withOptionalAuthParams<{ id: string }, unknown>(async (req, { params }, { userId: viewerId }) => {
  const { id } = await params;
  const user = await getUserById(id);
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const withListings = req.nextUrl.searchParams.get('listings') === '1';
  const isSelf = viewerId === id;
  const viewerFollows = viewerId && !isSelf ? await isFollowing(viewerId, id) : false;
  const isPrivate = !!user.isPrivate;
  const canSeeFull = !isPrivate || isSelf || viewerFollows;

  const [counts, rating, listings] = await Promise.all([
    getFollowCounts(id),
    canSeeFull ? getSellerRating(id) : Promise.resolve(null),
    withListings ? getSellerItems(id) : Promise.resolve(null),
  ]);

  const base = {
    id: user.id,
    name: user.name,
    avatar: user.avatar,
    isPrivate,
    followers: counts.followers,
    following: counts.following,
    viewerFollows,
    isSelf,
    restricted: !canSeeFull,
    ...(listings ? { listings } : {}),
  };

  if (!canSeeFull) return NextResponse.json(base);

  return NextResponse.json({
    ...base,
    bio: user.bio,
    createdAt: user.createdAt,
    totalLikes: user.totalLikes,
    totalListings: user.totalListings,
    ratingAverage: rating?.average ?? 0,
    ratingCount: rating?.count ?? 0,
  });
});
