import { NextResponse } from 'next/server';
import { v4 as uuid } from 'uuid';
import { withAuth, parseJson, apiError } from '@/lib/api-helpers';
import { checkRateLimit, messagesLimiter } from '@/lib/ratelimit';
import { isTrustedMediaUrl, ATTACHMENT_PREFIXES } from '@/lib/media-url';
import {
  sendMessage, getConversation, getAllMessagesBetween, markMessagesRead,
  markAllMessagesReadFromSender, getItemById, createNotification,
  getConversationList, getUnreadMessageCount, getUserById, getReplyTarget,
} from '@/lib/db';

export const POST = withAuth(async (req, { userId, getDisplayName }) => {
  const limited = await checkRateLimit(messagesLimiter, userId);
  if (limited) return limited;

  const senderName = await getDisplayName('SwipeFit User');

  const body = await parseJson<{
    receiverId?: string;
    itemId?: string;
    text?: string;
    replyToId?: string | null;
  }>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { receiverId, itemId, text, replyToId } = body;
  if (typeof receiverId !== 'string' || typeof itemId !== 'string' || !receiverId || !itemId || !text) {
    return apiError.badRequest('Missing fields');
  }
  if (typeof text !== 'string' || text.trim().length === 0) return apiError.badRequest('Message cannot be empty');
  if (text.length > 2000) return apiError.badRequest('Message too long (max 2000 chars)');
  if (userId === receiverId) return apiError.badRequest('Cannot message yourself');
  // Attachments must point at our own blob store (S-R02): blocks javascript:/data: URLs and tracking pixels.
  for (const prefix of ATTACHMENT_PREFIXES) {
    if (text.startsWith(prefix) && !isTrustedMediaUrl(text.slice(prefix.length))) {
      return apiError.badRequest('Invalid attachment');
    }
  }

  // The receiver must exist and the item must be the literal 'dm' or a real listing (S-14).
  if (!(await getUserById(receiverId))) return apiError.notFound('Recipient not found');
  const item = itemId === 'dm' ? null : await getItemById(itemId);
  if (itemId !== 'dm' && !item) return apiError.notFound('Item not found');

  // Reply previews come from the stored message, never from the client (S-14).
  let reply: { id: string; text: string; senderName: string } | null = null;
  if (typeof replyToId === 'string' && replyToId) {
    const target = await getReplyTarget(replyToId, userId, receiverId);
    if (target) reply = { ...target, text: target.text.slice(0, 140) };
  }

  const message = {
    id: uuid(), senderId: userId, senderName, receiverId, itemId, text,
    read: false, createdAt: Date.now(),
    replyToId: reply?.id ?? null,
    replyToText: reply?.text ?? null,
    replyToSender: reply?.senderName ?? null,
    reactions: {},
  };
  await sendMessage(message);
  await createNotification({
    id: `notif_${uuid()}`,
    userId: receiverId,
    type: 'message',
    title: `New message from ${senderName}`,
    body: text.length > 80 ? text.slice(0, 80) + '…' : text,
    payload: JSON.stringify({ senderId: userId, senderName, itemId, itemTitle: item?.title ?? '' }),
    createdAt: Date.now(),
  });
  return NextResponse.json({ ok: true, message });
});

export const GET = withAuth(async (req, { userId }) => {
  const { searchParams } = new URL(req.url);
  const itemId = searchParams.get('itemId');
  const otherId = searchParams.get('otherId');

  if (searchParams.get('count') === 'true') {
    return NextResponse.json({ count: await getUnreadMessageCount(userId) });
  }
  if (searchParams.get('list') === 'true') {
    return NextResponse.json(await getConversationList(userId));
  }
  if (!otherId) return apiError.badRequest('Missing otherId');
  if (!itemId) {
    return NextResponse.json(await getAllMessagesBetween(userId, otherId));
  }
  return NextResponse.json(await getConversation(userId, itemId, otherId));
});

export const PATCH = withAuth(async (req, { userId }) => {
  const body = await parseJson<{ senderId?: string; itemId?: string }>(req);
  if (!body) return apiError.badRequest('Invalid body');
  const { senderId, itemId } = body;
  if (!senderId) return apiError.badRequest('Missing senderId');
  if (itemId) {
    await markMessagesRead(userId, senderId, itemId);
  } else {
    await markAllMessagesReadFromSender(userId, senderId);
  }
  return NextResponse.json({ ok: true });
});
