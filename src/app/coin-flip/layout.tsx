import { notFound } from 'next/navigation';
import { coinFlipEnabled } from '@/lib/feature-flags';

// Coin Flip pages 404 unless COIN_FLIP_ENABLED=true (S-R10). Evaluate per request, not at build.
export const dynamic = 'force-dynamic';

export default function CoinFlipLayout({ children }: { children: React.ReactNode }) {
  if (!coinFlipEnabled()) notFound();
  return <>{children}</>;
}
