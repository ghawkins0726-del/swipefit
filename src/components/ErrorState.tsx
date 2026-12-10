'use client';

import { AlertTriangle } from 'lucide-react';

/** Shared full-area error block with an optional retry (U-02). */
export default function ErrorState({
  message = 'Something went wrong.',
  onRetry,
  className = '',
}: {
  message?: string;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={`flex flex-col items-center justify-center gap-3 px-6 py-16 text-center ${className}`}>
      <AlertTriangle size={28} className="text-[#E63946]" aria-hidden />
      <p className="text-sm text-[#AAAAAA]">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="px-5 py-2 rounded-full bg-[#E63946] text-white text-sm font-bold active:scale-95 transition-transform">
          Try again
        </button>
      )}
    </div>
  );
}
