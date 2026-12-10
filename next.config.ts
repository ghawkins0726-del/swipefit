import type { NextConfig } from "next";

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  {
    key: 'Content-Security-Policy-Report-Only',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com https://*.clerk.accounts.dev",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://images.unsplash.com https://api.dicebear.com https://*.public.blob.vercel-storage.com https://img.clerk.com",
      "font-src 'self'",
      "connect-src 'self' https://*.clerk.accounts.dev https://api.stripe.com https://*.public.blob.vercel-storage.com",
      "frame-src https://js.stripe.com https://*.clerk.accounts.dev",
      "media-src 'self' blob: https://*.public.blob.vercel-storage.com",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  // Single source of truth for the Coin Flip flag: COIN_FLIP_ENABLED (see src/lib/feature-flags.ts).
  // Inlined for client components at build time; default off.
  env: {
    NEXT_PUBLIC_COIN_FLIP_ENABLED: process.env.COIN_FLIP_ENABLED === 'true' ? 'true' : 'false',
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'api.dicebear.com' },
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
