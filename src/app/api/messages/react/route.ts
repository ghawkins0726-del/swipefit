import { NextResponse } from 'next/server';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { toggleReaction } from '@/lib/db';
import { isOneOf, REACTION_EMOJIS } from '@/lib/validate';

export const POST = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ messageId?: string; emoji?: string }>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { messageId, emoji } = body;
  if (!messageId || !emoji) return apiError.badRequest('Missing fields');
  if (typeof messageId !== 'string' || !isOneOf(emoji, REACTION_EMOJIS)) {
    return apiError.badRequest('Invalid reaction');
  }

  const result = await toggleReaction(messageId, userId, emoji);
  if (result === null) return apiError.notFound('Message not found');
  return NextResponse.json({ ok: true, action: result });
});
