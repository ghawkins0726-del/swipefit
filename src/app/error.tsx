'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-black px-6 text-center gap-4">
      <h1 className="text-xl font-black text-white">Something went wrong</h1>
      <p className="text-sm text-[#AAAAAA] max-w-xs">This page hit an unexpected error. You can try again or head back to the feed.</p>
      <div className="flex gap-3">
        <button onClick={reset} className="px-5 py-2.5 rounded-full bg-[#E63946] text-white text-sm font-bold">Try again</button>
        <Link href="/feed" className="px-5 py-2.5 rounded-full bg-[#262626] text-white text-sm font-bold">Back to feed</Link>
      </div>
    </div>
  );
}
