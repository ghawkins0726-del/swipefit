/**
 * Lazy-initialized Stripe client.
 * Calling `new Stripe(undefined!)` at module-load time crashes Next.js's
 * page-data collection step during `next build`. Wrapping the construction
 * in a function defers it until the request actually runs.
 */
import Stripe from 'stripe';
import { PAYOUT_DELAY_DAYS } from '@/lib/order-policy';
import { getOrCreateUser, claimStripeCustomerId } from '@/lib/db';

let _stripe: Stripe | null = null;

export function getStripe(): Stripe {
  if (_stripe) return _stripe;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY env var is not set');
  }
  _stripe = new Stripe(key, { apiVersion: '2026-04-22.dahlia' });
  return _stripe;
}

/**
 * Apply the 48h payout delay to a connected account (S-R12). Idempotent.
 * NOTE: Stripe documents delay_days as applying to direct / on_behalf_of charges;
 * verify in test mode that it delays payouts for this platform's destination
 * charges before relying on it (see implementation report).
 */
export async function applyPayoutDelay(accountId: string): Promise<void> {
  await getStripe().accounts.update(accountId, {
    settings: { payouts: { schedule: { interval: 'daily', delay_days: PAYOUT_DELAY_DAYS } } },
  });
}

/**
 * The one place a Stripe Customer is created for a user (S-17). Returns the user's
 * existing customer if they have one; otherwise creates it (metadata.userId, stable
 * idempotency key) and stores it race-safely. Subscription checkout and the saved-card
 * flow both use this, so a user never ends up with two customers and an orphaned card.
 */
export async function ensureStripeCustomer(userId: string, email?: string | null): Promise<string> {
  const user = await getOrCreateUser(userId);
  if (user.stripeCustomerId) return user.stripeCustomerId;

  const stripe = getStripe();
  const customer = await stripe.customers.create(
    { email: email ?? undefined, metadata: { userId } },
    { idempotencyKey: `customer_for_${userId}` },
  );
  const stored = await claimStripeCustomerId(userId, customer.id);
  if (stored !== customer.id) {
    // Lost a race with a concurrent request; ours is unused.
    await stripe.customers.del(customer.id).catch(() => {});
  }
  return stored;
}
