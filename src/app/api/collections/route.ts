import { NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { getCollections, createCollection } from '@/lib/db';

export const GET = withAuth(async (_req, { userId }) => {
  const collections = await getCollections(userId);
  return NextResponse.json(collections);
});

export const POST = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ name?: string; emoji?: string }>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { name, emoji = '🗂️' } = body;
  if (typeof name !== 'string' || !name.trim()) return apiError.badRequest('Name required');
  if (name.trim().length > 60) return apiError.badRequest('Name too long (max 60 chars)');
  if (typeof emoji !== 'string' || emoji.length > 8) return apiError.badRequest('Invalid emoji');

  const collection = await createCollection(userId, name.trim(), emoji);
  return NextResponse.json(collection, { status: 201 });
});
