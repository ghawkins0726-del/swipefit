import { NextResponse } from 'next/server';
import { withAuthParams, parseJson, apiError } from '@/lib/api-helpers';
import { addItemToCollection, removeItemFromCollection } from '@/lib/db';

// Both handlers are owner-scoped in SQL; a collection that isn't yours looks like it doesn't exist (S-R06).
export const POST = withAuthParams<{ id: string }, unknown>(async (req, { params }, { userId }) => {
  const { id: collectionId } = await params;
  const body = await parseJson<{ itemId?: string }>(req);
  if (!body?.itemId || typeof body.itemId !== 'string') return apiError.badRequest('itemId required');
  const owned = await addItemToCollection(collectionId, userId, body.itemId);
  if (!owned) return apiError.notFound('Collection not found');
  return NextResponse.json({ ok: true });
});

export const DELETE = withAuthParams<{ id: string }, unknown>(async (req, { params }, { userId }) => {
  const { id: collectionId } = await params;
  const body = await parseJson<{ itemId?: string }>(req);
  if (!body?.itemId || typeof body.itemId !== 'string') return apiError.badRequest('itemId required');
  const owned = await removeItemFromCollection(collectionId, userId, body.itemId);
  if (!owned) return apiError.notFound('Collection not found');
  return NextResponse.json({ ok: true });
});
