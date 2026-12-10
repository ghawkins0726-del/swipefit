import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-black px-6 text-center gap-4">
      <h1 className="text-xl font-black text-white">Page not found</h1>
      <p className="text-sm text-[#AAAAAA] max-w-xs">That page does not exist or has been removed.</p>
      <Link href="/feed" className="px-5 py-2.5 rounded-full bg-[#E63946] text-white text-sm font-bold">Back to feed</Link>
    </div>
  );
}
