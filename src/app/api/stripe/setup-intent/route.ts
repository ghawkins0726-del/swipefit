import { NextResponse } from 'next/server';
import { currentUser } from '@clerk/nextjs/server';
import { withAuth } from '@/lib/api-helpers';
import { getStripe, ensureStripeCustomer } from '@/lib/stripe';

export const POST = withAuth(async (_req, { userId }) => {
  const clerkUser = await currentUser();
  const customerId = await ensureStripeCustomer(userId, clerkUser?.emailAddresses?.[0]?.emailAddress);

  const setupIntent = await getStripe().setupIntents.create({
    customer: customerId,
    usage: 'off_session',
  });

  return NextResponse.json({ clientSecret: setupIntent.client_secret });
});
