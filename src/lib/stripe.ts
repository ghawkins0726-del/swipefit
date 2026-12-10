/**
 * Lazy-initialized Stripe client.
 * Calling `new Stripe(undefined!)` at module-load time crashes Next.js's
 * page-data collection step during `next build`. Wrapping the construction
 * in a function defers it until the request actually runs.
 */
import Stripe from 'stripe';
import { PAYOUT_DELAY_DAYS } from '@/lib/order-policy';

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
