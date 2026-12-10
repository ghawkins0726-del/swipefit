'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { COIN_FLIP_UI } from '@/lib/feature-flags';

interface ActiveOffer {
  id: string;
  status: 'pending' | 'accepted' | 'flipped';
  buyerId: string;
  sellerId: string;
  itemPrice: number;
  winAmount: number;
  lossAmount: number;
  expiresAt: number;
}

interface Props {
  itemId: string;
  myUserId: string;
}

export default function CoinFlipBanner({ itemId, myUserId }: Props) {
  const router = useRouter();
  const [offer, setOffer] = useState<ActiveOffer | null>(null);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState('');

  const fetchOffer = useCallback(() => {
    fetch(`/api/coin-flip/active?itemId=${encodeURIComponent(itemId)}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => d?.offer && setOffer(d.offer))
      .catch(() => {});
  }, [itemId]);

  useEffect(() => {
    if (!COIN_FLIP_UI) return;
    fetchOffer();
  }, [fetchOffer]);

  if (!COIN_FLIP_UI || !offer) return null;

  const isSeller = offer.sellerId === myUserId;
  const isBuyer = offer.buyerId === myUserId;
  const expired = Date.now() > offer.expiresAt;

  const respond = async (accepted: boolean) => {
    setResponding(true);
    setError('');
    try {
      const res = await fetch(`/api/coin-flip/${offer.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepted }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? 'Failed to respond');
        setResponding(false);
        return;
      }
      fetchOffer();
      setResponding(false);
    } catch {
      setError('Network error');
      setResponding(false);
    }
  };

  if (offer.status === 'pending' && isSeller && !expired) {
    return (
      <div className="mx-3 mb-2 bg-[#FF3B47]/8 border border-[#FF3B47]/20 rounded-2xl p-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-base">🪙</span>
          <p className="text-xs font-black text-white">Coin Flip Offer</p>
        </div>
        <div className="flex gap-2 mb-3">
          <div className="flex-1 bg-[#00C851]/10 rounded-xl py-1.5 text-center">
            <p className="text-[9px] font-bold text-[#00C851]">BUYER WINS</p>
            <p className="text-white font-black text-sm">${offer.winAmount.toFixed(2)}</p>
          </div>
          <div className="flex-1 bg-[#E63946]/10 rounded-xl py-1.5 text-center">
            <p className="text-[9px] font-bold text-[#E63946]">BUYER LOSES</p>
            <p className="text-white font-black text-sm">${offer.lossAmount.toFixed(2)}</p>
          </div>
        </div>
        {error && <p className="text-[#E63946] text-[10px] font-semibold mb-2">{error}</p>}
        <div className="flex gap-2">
          <button
            onClick={() => respond(false)}
            disabled={responding}
            className="flex-1 h-9 rounded-xl bg-white/8 text-white/60 text-xs font-black uppercase tracking-wider disabled:opacity-50"
          >
            Decline
          </button>
          <button
            onClick={() => respond(true)}
            disabled={responding}
            className="flex-1 h-9 rounded-xl bg-gradient-to-b from-[#FF3B47] to-[#E63946] text-white text-xs font-black uppercase tracking-wider disabled:opacity-50"
          >
            Accept
          </button>
        </div>
      </div>
    );
  }

  if (offer.status === 'accepted' && isBuyer) {
    return (
      <div className="mx-3 mb-2 bg-[#FF3B47]/8 border border-[#FF3B47]/20 rounded-2xl p-3">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-base">🪙</span>
          <p className="text-xs font-black text-white">Coin Flip Accepted!</p>
        </div>
        <p className="text-[11px] text-white/50 mb-3">
          Win: <strong className="text-[#00C851]">${offer.winAmount.toFixed(2)}</strong>
          {' '}·{' '}
          Lose: <strong className="text-[#E63946]">${offer.lossAmount.toFixed(2)}</strong>
        </p>
        <button
          onClick={() => router.push(`/coin-flip/${offer.id}`)}
          className="w-full h-10 rounded-xl bg-gradient-to-b from-[#FF3B47] to-[#E63946] text-white font-black text-sm uppercase tracking-widest shadow-[0_4px_16px_rgba(230,57,70,0.35)]"
        >
          Flip Now
        </button>
      </div>
    );
  }

  if (offer.status === 'pending' && isBuyer) {
    return (
      <div className="mx-3 mb-2 bg-white/4 border border-white/8 rounded-2xl p-3 flex items-center gap-2">
        <span className="text-base">🪙</span>
        <p className="text-[11px] text-white/50 font-semibold">Coin flip offer pending — waiting for seller…</p>
      </div>
    );
  }

  if (offer.status === 'flipped') {
    return (
      <div className="mx-3 mb-2 bg-white/4 border border-white/8 rounded-2xl p-3 flex items-center gap-2">
        <div className="w-4 h-4 rounded-full border-2 border-[#FF3B47]/30 border-t-[#FF3B47] animate-spin" />
        <p className="text-[11px] text-white/50 font-semibold">Flip in progress…</p>
      </div>
    );
  }

  return null;
}
