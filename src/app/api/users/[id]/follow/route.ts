import { NextResponse } from 'next/server';
import { withAuthParams, withOptionalAuthParams, apiError } from '@/lib/api-helpers';
import { followUser, unfollowUser, isFollowing, getUserById } from '@/lib/db';

export const POST = withAuthParams<{ id: string }, unknown>(
  async (_req, { params }, { userId }) => {
    const { id: targetId } = await params;
    if (targetId === userId) return apiError.badRequest("Can't follow yourself");

    const target = await getUserById(targetId);
    if (!target) return apiError.notFound('User not found');

    await followUser(userId, targetId);
    return NextResponse.json({ following: true });
  },
);

export const DELETE = withAuthParams<{ id: string }, unknown>(
  async (_req, { params }, { userId }) => {
    const { id: targetId } = await params;
    await unfollowUser(userId, targetId);
    return NextResponse.json({ following: false });
  },
);

export const GET = withOptionalAuthParams<{ id: string }, unknown>(
  async (_req, { params }, { userId }) => {
    if (!userId) return NextResponse.json({ following: false });
    const { id: targetId } = await params;
    const yes = await isFollowing(userId, targetId);
    return NextResponse.json({ following: yes });
  },
);
