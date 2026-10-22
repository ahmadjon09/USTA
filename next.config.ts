import type { NextConfig } from 'next';
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  allowedDevOrigins: ['*.e2b.app', 'localhost'],
  serverExternalPackages: ['pg'],
  // Next's Node tracer otherwise keeps only pg-cloudflare's empty Node export.
  // The Worker bundle must also contain its workerd/TCP implementation.
  outputFileTracingIncludes: {
    '/*': [
      './node_modules/pg-cloudflare/dist/**/*.js',
      './node_modules/pg-cloudflare/esm/**/*.mjs',
    ],
  },
  experimental: { optimizePackageImports: ['lucide-react'] },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), bluetooth=(self), geolocation=()' },
        ],
      },
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};
export default config;
