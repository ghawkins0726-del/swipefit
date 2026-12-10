/**
 * Small input-validation helpers (S-R08 / S-09). No dependencies.
 * Every helper returns null (or false) on bad input so callers can answer 400.
 */
import { isTrustedMediaUrl } from '@/lib/media-url';

/** Parse a money amount (number or numeric string) to dollars with 2dp, or null. */
export function parseMoney(v: unknown, { min = 1, max = 50_000 } = {}): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return null;
  const cents = Math.round(n * 100);
  if (cents < min * 100 || cents > max * 100) return null;
  return cents / 100;
}

export const CONDITIONS = ['new', 'like_new', 'good', 'fair'] as const;
// Matches src/app/sell/page.tsx
export const CATEGORIES = ['tops', 'bottoms', 'dresses', 'outerwear', 'shoes', 'accessories', 'other'] as const;

export function isOneOf<T extends string>(v: unknown, set: readonly T[]): v is T {
  return typeof v === 'string' && (set as readonly string[]).includes(v);
}

/** Trimmed non-empty string no longer than `max`, else null. */
export function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 && t.length <= max ? t : null;
}

/** Optional string: undefined/empty -> '', over-long or non-string -> null. */
export function optStr(v: unknown, max: number): string | null {
  if (v === undefined || v === null || v === '') return '';
  return typeof v === 'string' && v.length <= max ? v.trim() : null;
}

/** Array of short strings (styles, colors, sizes), bounded. */
export function strList(v: unknown, maxItems: number, maxLen: number): string[] | null {
  if (!Array.isArray(v) || v.length > maxItems) return null;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string' || x.length === 0 || x.length > maxLen) return null;
    out.push(x);
  }
  return out;
}

// Listing images: our blob store, plus Unsplash while seed listings exist.
function isTrustedImageUrl(raw: string): boolean {
  if (isTrustedMediaUrl(raw)) return true;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'images.unsplash.com';
  } catch {
    return false;
  }
}

/** 1..max trusted image URLs, else null. */
export function imageList(v: unknown, max = 10): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) return null;
  for (const x of v) if (typeof x !== 'string' || !isTrustedImageUrl(x)) return null;
  return v as string[];
}

/** Price tier used by the feed (kept in one place so create and edit agree). */
export function priceRangeFor(price: number): number {
  if (price >= 500) return 4;
  if (price >= 200) return 3;
  if (price >= 75) return 2;
  if (price >= 25) return 1;
  return 0;
}

/** Postgres unique-violation check for Neon errors. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

/** Reactions the chat UI offers; the API accepts only these. */
export const REACTION_EMOJIS = ['❤️', '😂', '👍', '🔥', '😮', '😢'] as const;

/** Escape LIKE/ILIKE wildcards so user input matches literally (use with ESCAPE '\\'). */
export function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, c => '\\' + c);
}

/** Parse an integer query param and clamp it into [min, max]. */
export function clampInt(v: string | null | undefined, def: number, min: number, max: number): number {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}
