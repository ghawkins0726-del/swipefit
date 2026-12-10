import { put } from '@vercel/blob';
import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { withAuth, apiError } from '@/lib/api-helpers';
import { checkRateLimit, uploadLimiter } from '@/lib/ratelimit';

// Exact-match MIME -> extension we choose (no SVG).
const ALLOWED = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png',  'png'],
  ['image/webp', 'webp'],
  ['image/gif',  'gif'],
]);
const MAX_BYTES = 10 * 1024 * 1024;

export const POST = withAuth(async (request, { userId }) => {
  const limited = await checkRateLimit(uploadLimiter, userId);
  if (limited) return limited;

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File | null;

    if (!file) return apiError.badRequest('No file provided');
    const ext = ALLOWED.get(file.type.toLowerCase());
    if (!ext) return apiError.badRequest('Invalid file type');
    if (file.size > MAX_BYTES) return apiError.badRequest('File too large (max 10 MB)');

    const folder = (formData.get('folder') as string | null) === 'chat' ? 'chat' : 'items';
    // Server-chosen path + explicit contentType so the stored extension always matches (S-R07 / S-20).
    const blob = await put(`${folder}/${userId}/${randomUUID()}.${ext}`, file, {
      access: 'public',
      contentType: file.type.toLowerCase(),
    });

    return NextResponse.json({ url: blob.url });
  } catch (error) {
    // Never expose internal error details to the client
    console.error('Upload error:', error);
    return NextResponse.json({ error: 'Upload failed' }, { status: 500 });
  }
});
