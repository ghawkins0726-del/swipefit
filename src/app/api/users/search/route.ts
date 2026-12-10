import { NextRequest, NextResponse } from 'next/server';
import { withOptionalAuth } from '@/lib/api-helpers';
import { searchUsers } from '@/lib/db';

export const GET = withOptionalAuth(async (req, { userId: viewerId }) => {
  const q = req.nextUrl.searchParams.get('q') ?? '';
  if (!q.trim()) return NextResponse.json([]);
  const users = await searchUsers(q, viewerId ?? undefined, 30);
  return NextResponse.json(users);
});
