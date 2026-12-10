/**
 * Route helpers — opt-in wrappers to eliminate the auth/parse/displayName
 * boilerplate that repeats across ~47 API routes.
 *
 * Adoption is incremental: routes can switch to these as they're touched.
 * Nothing here changes runtime behavior of existing routes.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth, currentUser } from '@clerk/nextjs/server';
import type { Ratelimit } from '@upstash/ratelimit';
import { ensureUser } from '@/lib/db';
import { checkRateLimit, defaultLimiter } from '@/lib/ratelimit';
import { isAdminRequest, isCronRequest } from '@/lib/admin-auth';

export type AuthedContext = {
  userId: string;
  /** Resolved Clerk display name with the same fallback logic used across routes. */
  getDisplayName: (fallback?: string) => Promise<string>;
  /** Clerk profile image URL for the signed-in user (one memoised Clerk call per request), or null. */
  getImageUrl: () => Promise<string | null>;
  /** Primary email address from Clerk, or null. */
  getEmail: () => Promise<string | null>;
};

export type AuthOptions = {
  /**
   * Per-user limiter applied before the handler. Omit for the default (120/min,
   * S-R05). Pass `null` to opt out when the route applies its own, different limit.
   */
  limiter?: Ratelimit | null;
};

function resolveLimiter(opts: AuthOptions): Ratelimit | null {
  return opts.limiter === undefined ? defaultLimiter : opts.limiter;
}

/**
 * Wrap a route handler so it only runs for authenticated requests.
 * Returns 401 automatically when there's no Clerk session, and makes sure the
 * user's DB row exists (B-04) so FK-bound writes cannot fail for new users.
 *
 * Usage:
 *   export const POST = withAuth(async (req, ctx) => {
 *     const name = await ctx.getDisplayName();
 *     ...
 *   });
 *
 * For dynamic routes that need `params`, prefer `withAuthParams` below.
 */
export function withAuth<T>(
  handler: (req: NextRequest, ctx: AuthedContext) => Promise<NextResponse<T> | NextResponse>,
  opts: AuthOptions = {},
) {
  return async (req: NextRequest) => {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const limited = await checkRateLimit(resolveLimiter(opts), userId);
    if (limited) return limited;
    await ensureUser(userId);
    return handler(req, { userId, ...makeClerkResolvers() });
  };
}

/**
 * Variant for dynamic route segments. Next.js 16 passes `params` as a Promise.
 */
export function withAuthParams<P, T>(
  handler: (
    req: NextRequest,
    args: { params: Promise<P> },
    ctx: AuthedContext,
  ) => Promise<NextResponse<T> | NextResponse>,
  opts: AuthOptions = {},
) {
  return async (req: NextRequest, args: { params: Promise<P> }) => {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const limited = await checkRateLimit(resolveLimiter(opts), userId);
    if (limited) return limited;
    await ensureUser(userId);
    return handler(req, args, { userId, ...makeClerkResolvers() });
  };
}

export type OptionalAuthContext = {
  /** Signed-in user id, or null for anonymous visitors. */
  userId: string | null;
};

/**
 * Variant for public-but-auth-aware routes with dynamic segments. Never 401s:
 * `ctx.userId` is null for signed-out visitors. Rate-limits signed-in users only
 * (anonymous reads are cheap and cacheable; the edge handles abuse).
 */
export function withOptionalAuthParams<P, T>(
  handler: (
    req: NextRequest,
    args: { params: Promise<P> },
    ctx: OptionalAuthContext,
  ) => Promise<NextResponse<T> | NextResponse>,
) {
  return async (req: NextRequest, args: { params: Promise<P> }) => {
    const { userId } = await auth();
    if (userId) {
      const limited = await checkRateLimit(defaultLimiter, userId);
      if (limited) return limited;
    }
    return handler(req, args, { userId: userId ?? null });
  };
}

/** Non-dynamic-route variant of `withOptionalAuthParams`. */
export function withOptionalAuth<T>(
  handler: (req: NextRequest, ctx: OptionalAuthContext) => Promise<NextResponse<T> | NextResponse>,
) {
  return async (req: NextRequest) => {
    const { userId } = await auth();
    if (userId) {
      const limited = await checkRateLimit(defaultLimiter, userId);
      if (limited) return limited;
    }
    return handler(req, { userId: userId ?? null });
  };
}

/**
 * Lazy Clerk lookups. One `currentUser()` call per request, shared by the
 * display-name and image-URL resolvers, and only made if a handler asks.
 */
function makeClerkResolvers() {
  let userPromise: ReturnType<typeof currentUser> | null = null;
  const clerkUser = () => (userPromise ??= currentUser());
  return {
    getDisplayName: async (fallback = 'User') => {
      const user = await clerkUser();
      return user?.username || `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || fallback;
    },
    getImageUrl: async () => (await clerkUser())?.imageUrl ?? null,
    getEmail: async () => (await clerkUser())?.emailAddresses?.[0]?.emailAddress ?? null,
  };
}

/**
 * Safe JSON body parser. Returns `null` for empty/malformed bodies so callers
 * can return a 400 instead of leaking an unhandled rejection into Next.js'
 * generic 500 page.
 */
export async function parseJson<T = unknown>(req: NextRequest): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function withAdmin<T>(
  handler: (req: NextRequest) => Promise<NextResponse<T> | NextResponse>,
) {
  return async (req: NextRequest) => {
    if (!isAdminRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return handler(req);
  };
}

export function withCron<T>(
  handler: (req: NextRequest) => Promise<NextResponse<T> | NextResponse>,
) {
  return async (req: NextRequest) => {
    if (!isCronRequest(req)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return handler(req);
  };
}

/** Standard error responses for consistency across new code. */
export const apiError = {
  unauthorized: () => NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
  forbidden: (msg = 'Forbidden') => NextResponse.json({ error: msg }, { status: 403 }),
  notFound: (msg = 'Not found') => NextResponse.json({ error: msg }, { status: 404 }),
  badRequest: (msg = 'Bad request') => NextResponse.json({ error: msg }, { status: 400 }),
  conflict: (msg = 'Conflict') => NextResponse.json({ error: msg }, { status: 409 }),
  server: (msg = 'Server error') => NextResponse.json({ error: msg }, { status: 500 }),
};
