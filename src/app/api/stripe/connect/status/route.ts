import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { getStripe } from '@/lib/stripe';
import { getOrCreateUser, setStripeAccountReady } from '@/lib/db';

export const GET = withAuth(async (_req, { userId }) => {
  const profile = await getOrCreateUser(userId);
  if (!profile.stripeAccountId) {
    return NextResponse.json({ connected: false });
  }

  const stripe = getStripe();
  const account = await stripe.accounts.retrieve(profile.stripeAccountId);

  const charges = account.charges_enabled;
  const payouts = account.payouts_enabled;
  const detailsSubmitted = account.details_submitted;
  const ready = !!(charges && payouts && detailsSubmitted);

  if (ready !== profile.stripeAccountReady) {
    await setStripeAccountReady(userId, ready);
  }

  return NextResponse.json({
    connected: true,
    ready,
    chargesEnabled: charges,
    payoutsEnabled: payouts,
    detailsSubmitted,
    requirementsDue: account.requirements?.currently_due ?? [],
  });
});
