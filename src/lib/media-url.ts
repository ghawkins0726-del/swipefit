/**
 * Trusted-media check for chat attachments (S-R02 / S-02).
 *
 * Attachments are encoded in message text as `__img__:<url>` / `__audio__:<url>`.
 * Only https URLs on Vercel Blob public hosts are allowed, which rules out
 * `javascript:`/`data:` URLs and third-party tracking pixels. Safe to import
 * from both server and client code.
 */
const BLOB_HOST = /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i;

export function isTrustedMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && BLOB_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

export const ATTACHMENT_PREFIXES = ['__img__:', '__audio__:'] as const;
