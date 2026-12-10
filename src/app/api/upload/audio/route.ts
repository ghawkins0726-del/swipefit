import { put } from '@vercel/blob';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { withAuth, apiError } from '@/lib/api-helpers';
import { checkRateLimit, uploadLimiter } from '@/lib/ratelimit';

// Exact-match allow-list: MIME (without parameters) -> extension we choose.
// audio/mp4 is what Safari/iOS records; keep it.
const ALLOWED = new Map<string, string>([
  ['audio/webm', 'webm'],
  ['audio/mp4',  'm4a'],
  ['audio/ogg',  'ogg'],
  ['audio/mpeg', 'mp3'],
  ['audio/wav',  'wav'],
  ['audio/x-wav', 'wav'],
]);
const MAX_BYTES = 5 * 1024 * 1024;

export const POST = withAuth(async (request, { userId }) => {
  const limited = await checkRateLimit(uploadLimiter, userId);
  if (limited) return limited;

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) return apiError.badRequest('No file provided');

    // `audio/webm;codecs=opus` -> `audio/webm`. Exact match only: an empty or partial type must fail.
    const baseType = file.type.split(';')[0].trim().toLowerCase();
    const ext = ALLOWED.get(baseType);
    if (!ext) return apiError.badRequest('Invalid audio type');
    if (file.size > MAX_BYTES) return apiError.badRequest('File too large (max 5 MB)');

    // Server-chosen path and explicit contentType: the client filename never reaches the blob store (S-R07).
    const blob = await put(`chat/audio/${userId}/${randomUUID()}.${ext}`, file, {
      access: 'public',
      contentType: baseType,
    });

    return NextResponse.json({ url: blob.url });
  } catch (error) {
    console.error('Audio upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
});
