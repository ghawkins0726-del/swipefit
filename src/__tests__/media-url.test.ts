import { describe, it, expect } from 'vitest';
import { isTrustedMediaUrl, ATTACHMENT_PREFIXES } from '@/lib/media-url';

describe('isTrustedMediaUrl', () => {
  it.each([
    'https://abc123.public.blob.vercel-storage.com/chat/photo.jpg',
    'https://Store-9.PUBLIC.blob.vercel-storage.com/a.webm',
  ])('accepts %s', u => expect(isTrustedMediaUrl(u)).toBe(true));

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/png;base64,AAAA',
    'http://abc123.public.blob.vercel-storage.com/a.jpg',
    'https://example.com/a.jpg',
    'https://public.blob.vercel-storage.com/a.jpg',
    'https://abc.public.blob.vercel-storage.com.evil.com/a.jpg',
    'https://evil.com/abc.public.blob.vercel-storage.com',
    'https://abc.public.blob.vercel-storage.com@evil.com/',
    'https://a.b.public.blob.vercel-storage.com/a.jpg',
    'file:///etc/passwd',
    '//abc.public.blob.vercel-storage.com/a.jpg',
    '',
    '   ',
    'not a url',
  ])('rejects %j', u => expect(isTrustedMediaUrl(u)).toBe(false));

  it('does not throw on nullish values smuggled past the type system', () => {
    expect(isTrustedMediaUrl(undefined as unknown as string)).toBe(false);
    expect(isTrustedMediaUrl(null as unknown as string)).toBe(false);
  });

  it('exposes the attachment prefixes', () => {
    expect(ATTACHMENT_PREFIXES).toEqual(['__img__:', '__audio__:']);
  });
});
