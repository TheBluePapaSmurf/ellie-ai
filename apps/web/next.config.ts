import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Workspace packages/modules ship TypeScript source; Next compiles them.
  transpilePackages: ['@ellie/core'],
  output: 'standalone',
  poweredByHeader: false,
};

export default nextConfig;
