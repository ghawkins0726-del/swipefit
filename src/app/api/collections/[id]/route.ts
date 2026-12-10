import { NextResponse } from 'next/server';
import { withAuthParams, apiError } from '@/lib/api-helpers';
import { deleteCollection, getCollectionItems } from '@/lib/db';

export const GET = withAuthParams<{ id: string }, unknown>(
  async (_req, { params }, { userId }) => {
    const { id } = await params;
    const items = await getCollectionItems(id, userId);
    if (!items) return apiError.notFound('Collection not found');
    return NextResponse.json(items);
  },
);

export const DELETE = withAuthParams<{ id: string }, unknown>(
  async (_req, { params }, { userId }) => {
    const { id } = await params;
    await deleteCollection(id, userId);
    return NextResponse.json({ ok: true });
  },
);
