import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@iching/core'],
  outputFileTracingIncludes: {
    '/api/**': ['../../packages/iching-core/data/cities15000.tsv'],
    '/chart/**': ['../../packages/iching-core/data/cities15000.tsv'],
  },
};

export default nextConfig;
