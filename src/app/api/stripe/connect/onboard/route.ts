import { env } from '@/lib/env';
import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-helpers';
import { getStripe, applyPayoutDelay } from '@/lib/stripe';
import { getOrCreateUser, setStripeAccountId } from '@/lib/db';

export const POST = withAuth(async (_req, { userId, getEmail }) => {
  const stripe = getStripe();
  const profile = await getOrCreateUser(userId);
  const email = await getEmail();

  let accountId = profile.stripeAccountId;

  if (!accountId) {
    const account = await stripe.accounts.create({
      type: 'express',
      country: 'US',
      email: email ?? undefined,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      business_type: 'individual',
      metadata: { userId },
    });
    accountId = account.id;
    await setStripeAccountId(userId, accountId);
  }

  await applyPayoutDelay(accountId).catch(err => console.error('applyPayoutDelay failed:', err));

  const baseUrl = env.siteUrl;
  const link = await stripe.accountLinks.create({
    account: accountId,
    refresh_url: `${baseUrl}/connect/refresh`,
    return_url: `${baseUrl}/connect/return`,
    type: 'account_onboarding',
  });

  return NextResponse.json({ url: link.url, accountId });
});
