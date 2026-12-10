/**
 * Feature flags (S-R10).
 *
 * COIN_FLIP_ENABLED: Coin Flip is a chance-priced real-money charge with known
 * money bugs (S-03) and unresolved legal/processor questions (S-10). It is OFF
 * unless the variable is exactly "true". The server reads COIN_FLIP_ENABLED at
 * request time; client UI reads COIN_FLIP_UI, which next.config.ts inlines at
 * build time from the same variable (change the env var => redeploy).
 */
import { NextResponse } from 'next/server';

export function coinFlipEnabled(): boolean {
  return process.env.COIN_FLIP_ENABLED === 'true';
}

/** For client components: hide Coin Flip entry points unless enabled at build time. */
export const COIN_FLIP_UI: boolean = process.env.NEXT_PUBLIC_COIN_FLIP_ENABLED === 'true';

/**
 * Wrap a route handler so it returns 404 (before auth or any work) when Coin
 * Flip is disabled. Works for handlers with or without a route-params argument.
 */
export function coinFlipGate<A extends unknown[], R extends Response>(
  handler: (...args: A) => Promise<R>,
): (...args: A) => Promise<R | NextResponse> {
  return async (...args: A) =>
    coinFlipEnabled() ? handler(...args) : NextResponse.json({ error: 'Not found' }, { status: 404 });
}
