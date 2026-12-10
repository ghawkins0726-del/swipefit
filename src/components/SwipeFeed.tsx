'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { AnimatePresence, motion, useMotionValue, useTransform } from 'framer-motion';
import SwipeCard from './SwipeCard';
import { Item } from '@/lib/types';
import CoinFlipModal from './CoinFlipModal';
import { COIN_FLIP_UI } from '@/lib/feature-flags';

interface Props { userId: string; }

/* ── Reduced-motion hook ────────────────────────────────────────── */
function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return reduced;
}

/* ── Glow action button ─────────────────────────────────────────── */
function GlowButton({
  children, onClick, size = 'md', glowColor, variant = 'dark', label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  size?: 'sm' | 'md';
  glowColor: string;
  variant?: 'dark' | 'light';
  label: string;
}) {
  const [pressed, setPressed] = useState(false);
  const dim = size === 'sm' ? 54 : 64;
  const bg = variant === 'light'
    ? (pressed ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0.93)')
    : (pressed ? 'rgba(30,30,36,0.95)' : 'rgba(22,22,28,0.88)');
  const border = variant === 'light'
    ? `2px solid ${glowColor}55`
    : '1.5px solid rgba(255,255,255,0.10)';
  const shadow = pressed
    ? `0 0 36px 16px ${glowColor}CC, 0 0 72px 28px ${glowColor}55`
    : `0 0 22px 8px ${glowColor}88, 0 0 44px 16px ${glowColor}44`;

  return (
    <button
      aria-label={label}
      onClick={onClick}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onMouseLeave={() => setPressed(false)}
      onTouchStart={() => setPressed(true)}
      onTouchEnd={() => setPressed(false)}
      style={{
        width: dim, height: dim,
        borderRadius: '50%',
        background: bg,
        backdropFilter: variant === 'dark' ? 'blur(16px)' : 'none',
        WebkitBackdropFilter: variant === 'dark' ? 'blur(16px)' : 'none',
        border,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
        boxShadow: shadow,
        transform: pressed ? 'scale(0.91)' : 'scale(1)',
        transition: 'box-shadow 0.15s ease, transform 0.1s ease',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}

/* ── Icons ──────────────────────────────────────────────────────── */
const UndoIcon = () => (
  <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="rgba(210,210,225,0.85)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>
);
const XIcon = () => (
  <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#E63946" strokeWidth="2.8" strokeLinecap="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);
const HeartIcon = () => (
  <svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="#22c55e" stroke="#22c55e" strokeWidth="1">
    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
  </svg>
);

/* ── Main feed ──────────────────────────────────────────────────── */
export default function SwipeFeed({ userId }: Props) {
  const [stack, setStack] = useState<(Item & { _reason?: string; matchScore?: number })[]>([]);
  const [loading, setLoading] = useState(true);
  const [swipeCount, setSwipeCount] = useState(0);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [lastSwiped, setLastSwiped] = useState<{ item: Item & { _reason?: string; matchScore?: number }; action: string } | null>(null);
  const [showCoinFlip, setShowCoinFlip] = useState(false);
  const [swipeError, setSwipeError] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();
  const feedRef = useRef<HTMLDivElement>(null);

  // Image index lifted here so progress dots can live outside the card
  const [imgIndex, setImgIndex] = useState(0);
  const topItem = stack[0];
  useEffect(() => { setImgIndex(0); }, [topItem?.id]);

  // Background drag glow
  const cardX = useMotionValue(0);
  const bgGreenOpacity = useTransform(cardX, [0, 5, 200], [0, 0, 0.18]);
  const bgRedOpacity   = useTransform(cardX, [-200, -5, 0], [0.18, 0, 0]);

  const fetchBatch = useCallback(async () => {
    try {
      const res = await fetch('/api/feed?batch=8');
      const data = await res.json();
      if (!data.feed?.length) { setEmpty(true); }
      else {
        setStack(prev => {
          const existingIds = new Set(prev.map((i: Item) => i.id));
          const fresh = data.feed.filter((i: Item) => !existingIds.has(i.id));
          return [...prev, ...fresh];
        });
        setEmpty(false);
      }
    } catch { /* network error */ }
    setLoading(false);
  }, []);

  useEffect(() => { fetchBatch(); }, [fetchBatch]);
  useEffect(() => { if (stack.length <= 2 && !loading) fetchBatch(); }, [stack.length, loading, fetchBatch]);

  // Put an unsaved swipe's card back on top of the stack so nothing is lost
  // silently. Guards against double-insert if the user already undid it.
  const restoreCard = (item: Item & { _reason?: string; matchScore?: number }, message: string) => {
    setStack(prev => (prev.some(i => i.id === item.id) ? prev : [item, ...prev]));
    setSwipeCount(c => Math.max(0, c - 1));
    setLastSwiped(null);
    setImgIndex(0);
    setSwipeError(message);
    setTimeout(() => setSwipeError(null), 2500);
  };

  const handleSwipe = async (action: 'like' | 'dislike' | 'superlike') => {
    const item = stack[0];
    if (!item) return;
    cardX.set(0);
    setLastSwiped({ item, action });
    setLastAction(action);
    // Reset the image index in the same batch as the stack update — the effect
    // above runs post-paint, one frame too late for the next card's first render.
    setImgIndex(0);
    setStack(prev => prev.slice(1));
    setSwipeCount(c => c + 1);
    setTimeout(() => setLastAction(null), 600);

    // Optimistic UI, but never silently lose a swipe: the server can 429 (rate
    // limit) or fail transiently, and /api/feed excludes items by *recorded*
    // swipes — a dropped like would just reappear later with no trace.
    const post = () => fetch('/api/swipe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: item.id, action }),
    });
    try {
      let res = await post();
      if (!res.ok && res.status !== 429) res = await post(); // one retry for transient failures
      if (!res.ok) {
        restoreCard(item, res.status === 429
          ? 'Whoa, slow down — that one didn’t save'
          : 'That swipe didn’t save — try again');
      }
    } catch {
      restoreCard(item, 'No connection — that swipe didn’t save');
    }
  };

  const handleUndo = async () => {
    if (!lastSwiped) return;
    setImgIndex(0); // same reason as in handleSwipe — reset with the stack update
    setStack(prev => [lastSwiped.item, ...prev]);
    setSwipeCount(c => Math.max(0, c - 1));
    setLastSwiped(null);
    const undone = lastSwiped.item;
    try {
      const res = await fetch('/api/swipe/undo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: undone.id }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      // The swipe is still recorded server-side: take the card back off the stack.
      setStack(prev => prev.filter(i => i.id !== undone.id));
      setSwipeCount(c => c + 1);
      setLastSwiped(null);
      setSwipeError('Couldn’t undo — that swipe is still saved');
      setTimeout(() => setSwipeError(null), 2500);
    }
  };

  const exitX      = reducedMotion ? 0 : (lastAction === 'like' || lastAction === 'superlike' ? 600 : -600);
  const exitRotate = reducedMotion ? 0 : (lastAction === 'like' || lastAction === 'superlike' ? 22 : -22);

  const handlersRef = useRef({ handleSwipe, handleUndo });
  handlersRef.current = { handleSwipe, handleUndo };

  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    const handler = (e: KeyboardEvent) => {
      const { handleSwipe: swipe, handleUndo: undo } = handlersRef.current;
      if (e.key === 'ArrowLeft') { e.preventDefault(); swipe('dislike'); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); swipe('like'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); swipe('superlike'); }
      else if (e.key === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); undo(); }
    };
    el.addEventListener('keydown', handler);
    return () => el.removeEventListener('keydown', handler);
  }, []);

  if (loading && stack.length === 0) {
    return (
      <div className="flex items-center justify-center h-full bg-black" role="status" aria-label="Loading feed">
        <div className="w-8 h-8 border-[3px] border-[#E63946] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (empty && stack.length === 0) {
    return (
      <div className="flex items-center justify-center h-full bg-black">
        <div className="text-center px-8">
          <div className="text-4xl mb-4">✨</div>
          <h3 className="font-black text-lg text-white mb-2">You&apos;ve seen everything!</h3>
          <p className="text-white/50 text-sm mb-6">Check back soon — new drops daily.</p>
          <button onClick={() => { setStack([]); setEmpty(false); setLoading(true); fetchBatch(); }}
            className="bg-[#E63946] text-white px-6 py-2.5 rounded-full font-bold text-sm">
            Refresh feed
          </button>
        </div>
      </div>
    );
  }

  const numImages = topItem?.images.length ?? 0;

  return (
    <div
      ref={feedRef}
      tabIndex={0}
      role="application"
      aria-label="Swipe feed — use arrow keys to swipe"
      className="absolute inset-0 bg-black flex flex-col outline-none"
      style={{ touchAction: 'none', overscrollBehavior: 'none',
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 88px)',
        paddingBottom: 'calc(max(16px, env(safe-area-inset-bottom)) + 72px)',
        paddingLeft: 16, paddingRight: 16 }}
    >
      {/* Background drag glow */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
        <motion.div style={{ opacity: bgGreenOpacity, background: 'radial-gradient(ellipse at 60% 50%, rgba(34,197,94,0.25) 0%, transparent 65%)' }} className="absolute inset-0" />
        <motion.div style={{ opacity: bgRedOpacity, background: 'radial-gradient(ellipse at 40% 50%, rgba(230,57,70,0.25) 0%, transparent 65%)' }} className="absolute inset-0" />
      </div>

      {/* ── Card stack ── */}
      <div className="flex-1 relative min-h-0 z-10">
        <AnimatePresence>
          {stack.slice(0, 3).map((item, index) => (
            <motion.div
              key={item.id}
              style={{ zIndex: 10 - index, scale: 1 - index * 0.025, y: index * 7 }}
              exit={reducedMotion
                ? { opacity: 0, transition: { duration: 0.15 } }
                : { x: exitX, opacity: 0, rotate: exitRotate,
                    transition: { type: 'spring', stiffness: 260, damping: 26, opacity: { duration: 0.15 } } }}
              className="absolute inset-0"
            >
              <SwipeCard
                item={item}
                onSwipe={handleSwipe}
                isTop={index === 0}
                onDragUpdate={index === 0 ? v => cardX.set(v) : undefined}
                imgIndex={index === 0 ? imgIndex : 0}
                onImgChange={index === 0 ? setImgIndex : () => {}}
              />
            </motion.div>
          ))}
        </AnimatePresence>

        {/* Swipe feedback badge */}
        <AnimatePresence>
          {lastAction && (
            <motion.div
              key={lastAction + swipeCount}
              initial={{ opacity: 0, scale: 0.7, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 500, damping: 30 }}
              className={`absolute top-1/3 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-6 py-2 rounded-full font-black text-sm uppercase tracking-widest text-white ${
                lastAction === 'like'
                  ? 'bg-green-500 shadow-[0_0_30px_rgba(34,197,94,0.7)]'
                  : 'bg-[#E63946] shadow-[0_0_30px_rgba(230,57,70,0.7)]'
              }`}
            >
              {lastAction === 'like' ? '❤ Liked' : lastAction === 'superlike' ? '⭐ Superliked' : '✕ Passed'}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── Progress lines (below card, above buttons) ── */}
      {numImages > 1 && (
        <div className="flex gap-1.5 justify-center py-4 z-10 flex-shrink-0">
          {Array.from({ length: numImages }).map((_, i) => (
            <div
              key={i}
              className="h-[3px] rounded-full transition-all duration-200"
              style={{
                width: 28,
                background: i === imgIndex ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.25)',
              }}
            />
          ))}
        </div>
      )}

      {/* ── Action buttons — 4-col grid: dislike · undo · like · coin flip ── */}
      <div className={`grid ${COIN_FLIP_UI ? 'grid-cols-4' : 'grid-cols-3'} items-center z-10 flex-shrink-0 pt-6`}>
        <div className="flex justify-center">
          <GlowButton label="Pass" size="md" glowColor="#E63946" variant="light" onClick={() => handleSwipe('dislike')}>
            <XIcon />
          </GlowButton>
        </div>
        <div className="flex justify-center">
          <GlowButton label="Undo" size="sm" glowColor="#9696AA" variant="dark" onClick={handleUndo}>
            <UndoIcon />
          </GlowButton>
        </div>
        <div className="flex justify-center">
          <GlowButton label="Like" size="md" glowColor="#22C55E" variant="light" onClick={() => handleSwipe('like')}>
            <HeartIcon />
          </GlowButton>
        </div>
        {COIN_FLIP_UI && (
          <div className="flex justify-center">
            <GlowButton label="Coin flip" size="sm" glowColor="#FF3B47" variant="dark" onClick={() => setShowCoinFlip(true)}>
              <span aria-hidden="true" style={{ fontSize: 18 }}>🪙</span>
            </GlowButton>
          </div>
        )}
      </div>

      {/* ── Unsaved-swipe toast ── */}
      <AnimatePresence>
        {swipeError && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            role="alert"
            className="absolute bottom-32 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-5 py-2.5 rounded-full font-bold text-xs uppercase tracking-widest text-white bg-[#161616] border border-white/15 shadow-[0_0_24px_rgba(0,0,0,0.6)] whitespace-nowrap"
          >
            {swipeError}
          </motion.div>
        )}
      </AnimatePresence>

      {stack[0] && (
        <CoinFlipModal
          item={stack[0]}
          open={showCoinFlip}
          onClose={() => setShowCoinFlip(false)}
        />
      )}

      {/* ── Swipe action badge ── */}
      <AnimatePresence>
        {lastAction && (
          <motion.div
            key={lastAction + swipeCount}
            initial={{ opacity: 0, scale: 0.7, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ type: 'spring', stiffness: 500, damping: 30 }}
            className={`absolute top-1/3 left-1/2 -translate-x-1/2 z-50 pointer-events-none px-6 py-2 rounded-full font-black text-sm uppercase tracking-widest text-white ${
              lastAction === 'like'
                ? 'bg-green-500 shadow-[0_0_30px_rgba(34,197,94,0.7)]'
                : 'bg-[#E63946] shadow-[0_0_30px_rgba(230,57,70,0.7)]'
            }`}
          >
            {lastAction === 'like' ? '❤ Liked' : '✕ Passed'}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
