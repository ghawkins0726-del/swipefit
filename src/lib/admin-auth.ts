import { timingSafeEqual } from 'crypto';
import type { NextRequest } from 'next/server';

/** Constant-time check of the x-admin-secret header against ADMIN_SECRET. Fails closed if unset. */
export function isAdminRequest(req: NextRequest): boolean {
  const expected = process.env.ADMIN_SECRET;
  const got = req.headers.get('x-admin-secret');
  if (!expected || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Fails closed if CRON_SECRET is unset. */
export function isCronRequest(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  const got = req.headers.get('authorization');
  if (!expected || !got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(`Bearer ${expected}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
