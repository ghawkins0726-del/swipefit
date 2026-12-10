/**
 * Single place that reads and validates environment variables (S-R13 / S-21).
 *
 * Every property is a lazy getter so `next build` never fails at import time
 * (same reason src/lib/stripe.ts is lazy); a missing variable throws a clear
 * error at the moment it is first needed.
 *
 * Database: the canonical variable is POSTGRES_URL (what the Vercel Neon
 * integration sets). DATABASE_URL is accepted as a fallback so an env file
 * created from older docs keeps working.
 */
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} (see .env.local.example)`);
  return v;
}

export const env = {
  get dbUrl(): string {
    const v = process.env.POSTGRES_URL || process.env.DATABASE_URL;
    if (!v) {
      throw new Error('Missing database URL: set POSTGRES_URL (or DATABASE_URL). Run `vercel env pull .env.local` or see .env.local.example.');
    }
    return v;
  },
  /** Public site origin without trailing slash, used for Stripe/Clerk redirects. */
  get siteUrl(): string {
    return req('NEXT_PUBLIC_URL').replace(/\/+$/, '');
  },
  get stripeWebhookSecret(): string { return req('STRIPE_WEBHOOK_SECRET'); },
  get stripePriceId(): string { return req('STRIPE_PRICE_ID'); },
  /** Optional: callers decide what to do when unset (never compare against "undefined"). */
  get cronSecret(): string | undefined { return process.env.CRON_SECRET || undefined; },
  get adminSecret(): string | undefined { return process.env.ADMIN_SECRET || undefined; },
};
