import type {NextConfig} from 'next';
const pageCache = [{key: 'Cache-Control', value: 'public, s-maxage=300, stale-while-revalidate=3600'}];
const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
  agentRules: false,
  experimental: {agentUpgrade: false},
  async headers() {
    return [
      {source: '/', headers: pageCache},
      {source: '/how-it-works', headers: pageCache},
      {source: '/receipts', headers: pageCache},
    ];
  },
};
export default config;
