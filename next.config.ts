import type { NextConfig } from 'next';
import { crossOriginIsolationHeaders } from './lib/cross-origin';
// Static Vite shell has no Next.js nonce. Restrict it to its existing origin
// instead of weakening the CSP on authenticated Next pages or API routes.
const topicsCsp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://i.ibb.co",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  ...(process.env.NODE_ENV === 'production' ? ["frame-ancestors 'none'"] : []),
].join('; ');
const isolationHeaders = Object.entries(crossOriginIsolationHeaders()).map(([key, value]) => ({
  key,
  value,
}));
const config: NextConfig = {
  // Keep /topics/ inside the installable app's scope in Next dev/Node too.
  // Workers Assets serves the same index.html directly in production.
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/topics', destination: '/topics/index.html' },
      // MCP/OAuth discovery documents must live at the exact `/.well-known/...`
      // address. Next.js does not route a folder whose name starts with a dot,
      // so the public paths are rewritten to the `/well-known/*` handlers.
      {
        source: '/.well-known/oauth-authorization-server',
        destination: '/well-known/oauth-authorization-server',
      },
      {
        source: '/.well-known/oauth-protected-resource',
        destination: '/well-known/oauth-protected-resource',
      },
      {
        source: '/.well-known/oauth-protected-resource/:path*',
        destination: '/well-known/oauth-protected-resource',
      },
    ];
  },
  poweredByHeader: false,
  devIndicators: false,
  reactStrictMode: true,
  allowedDevOrigins: ['*.e2b.app', 'localhost'],
  experimental: { optimizePackageImports: ['lucide-react'] },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
          ...isolationHeaders,
        ],
      },
      {
        source: '/voice/asr-worker.js',
        headers: [
          { key: 'Content-Type', value: 'text/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          ...isolationHeaders,
        ],
      },
      {
        source: '/voice/asr-helper.js',
        headers: [
          { key: 'Content-Type', value: 'text/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          ...isolationHeaders,
        ],
      },
      {
        source: '/voice/capture-worklet.js',
        headers: [
          { key: 'Content-Type', value: 'text/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          ...isolationHeaders,
        ],
      },
      {
        source: '/voice/:path*.wasm',
        headers: [
          { key: 'Content-Type', value: 'application/wasm' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          ...isolationHeaders,
        ],
      },
      {
        source: '/topics/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: topicsCsp },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
      {
        source: '/topics/assets/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/topics/manifest.webmanifest',
        headers: [{ key: 'Content-Type', value: 'application/manifest+json' }],
      },
      {
        source: '/topics/sw.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }],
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
