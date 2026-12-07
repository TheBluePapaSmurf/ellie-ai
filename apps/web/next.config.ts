import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  // Workspace packages/modules ship TypeScript source; Next compiles them.
  transpilePackages: [
    '@ellie/core',
    '@ellie/ui',
    '@ellie/mod-auth',
    '@ellie/mod-dashboard',
    '@ellie/mod-products',
    '@ellie/mod-credits',
    '@ellie/mod-generation',
    '@ellie/mod-models',
    '@ellie/mod-templates',
    '@ellie/mod-prompt-library',
    '@ellie/mod-media',
    '@ellie/mod-editor',
    '@ellie/mod-avatars',
    '@ellie/mod-daily',
    '@ellie/mod-billing',
    '@ellie/mod-admin',
    '@ellie/mod-custom-plans',
    '@ellie/mod-post-scheduler',
  ],
  output: 'standalone',
  experimental: {
    // AI planning and house-style detection answer in 10–40 s; the default proxy timeout is 30 s.
    proxyTimeout: 120_000,
  },
  poweredByHeader: false,
  // Same-origin API: the browser only talks to the web app, so auth cookies stay first-party.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(nextConfig);
