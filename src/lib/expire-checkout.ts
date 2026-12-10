import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';

/**
 * Expire an open Stripe Checkout session so it can no longer be paid (S-R09).
 * Returns 'paid' if the session was already completed/paid - the caller must NOT
 * cancel the order in that case (the webhook will advance it). Any other Stripe
 * error is rethrown so the caller can retry later rather than release a
 * reservation whose session may still be payable.
 */
export async function expireCheckoutSession(sessionId: string): Promise<'expired' | 'paid'> {
  const stripe = getStripe();
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return 'expired';
  } catch (err) {
    // Expire fails on sessions that are already complete or already expired. Look at the real state.
    const session: Stripe.Checkout.Session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status === 'complete') return 'paid';
    if (session.status === 'expired') return 'expired';
    throw err;
  }
}
