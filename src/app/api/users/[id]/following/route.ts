import { NextResponse } from 'next/server';
import { withOptionalAuthParams } from '@/lib/api-helpers';
import { getFollowing, getUserById, canViewFullProfile } from '@/lib/db';

/** GET → list of users that follows [id]. Hidden from non-followers when [id] is private. */
export const GET = withOptionalAuthParams<{ id: string }, unknown>(async (_req, { params }, { userId: viewerId }) => {
  const { id } = await params;
  const owner = await getUserById(id);
  if (!owner) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await canViewFullProfile(viewerId, id, !!owner.isPrivate))) {
    return NextResponse.json({ error: 'This profile is private' }, { status: 403 });
  }
  return NextResponse.json(await getFollowing(id, 100));
});
