import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextResponse, type NextRequest } from 'next/server';

const isPublicRoute = createRouteMatcher([
  '/',
  '/sign-in(.*)',
  '/sign-up(.*)',
  '/api/items(.*)',
  '/api/search(.*)',
  '/api/trending(.*)',
  '/api/classify-batch(.*)',
  '/api/migrate(.*)',
  '/api/stripe/webhook',
  // Secret-header endpoints (no Clerk session): each route verifies ADMIN_SECRET / CRON_SECRET itself and fails closed (S-R12).
  '/api/admin/refund',
  '/api/cron/complete-orders',
  '/api/cron/sweep-orders',
  '/api/similarity',
  '/api/seed',
  '/waitlist',
  '/api/waitlist(.*)',
]);

// Public pages (S-R14 / U-05): item and profile pages render for signed-out visitors.
// The page shells are public; the data routes enforce privacy themselves.
const isPublicPage = createRouteMatcher(['/item/(.*)', '/user/(.*)']);

// Public-but-auth-aware reads: GET /api/users/[id] returns limited info for private
// profiles (see route). Everything else under /api/users (search, follow, lists) stays protected.
const isPublicUserRead = (req: NextRequest) =>
  (req.method === 'GET' || req.method === 'HEAD') &&
  /^\/api\/users\/(?!search$)[^/]+$/.test(req.nextUrl.pathname);

const isSignUpRoute = createRouteMatcher(['/sign-up(.*)']);

export default clerkMiddleware(async (auth, req) => {
  // Pre-launch gating: funnel cold sign-up traffic to the waitlist. Clerk's
  // Restricted mode already blocks un-invited sign-ups, but redirecting keeps
  // people in the funnel instead of showing a dead-end "you need an invite"
  // wall. Invitation links carry a __clerk_ticket param — let those through so
  // invited users can actually complete sign-up.
  if (
    process.env.WAITLIST_MODE === '1' &&
    isSignUpRoute(req) &&
    !req.nextUrl.searchParams.has('__clerk_ticket')
  ) {
    return NextResponse.redirect(new URL('/waitlist', req.url));
  }

  if (!isPublicRoute(req) && !isPublicPage(req) && !isPublicUserRead(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
