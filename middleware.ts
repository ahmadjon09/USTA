import { NextResponse, type NextRequest } from 'next/server';
export function middleware(request: NextRequest) {
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const dev = process.env.NODE_ENV !== 'production';
  const csp = [
    "default-src 'self'",
    dev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://i.ibb.co",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(!dev ? ["frame-ancestors 'none'", 'upgrade-insecure-requests'] : []),
  ].join('; ');
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  // Images are immutable once uploaded (a replacement gets a new id), so they
  // can be cached per browser. Everything else — JSON, HTML — stays no-store.
  const pathname = request.nextUrl.pathname;
  const cacheableImage =
    /^\/api\/images\/[^/]+$/.test(pathname) ||
    /^\/api\/public\/[a-zA-Z0-9_-]{32}\/photo$/.test(pathname);
  if (cacheableImage) {
    response.headers.set('Cache-Control', 'private, max-age=300');
    response.headers.set('Cloudflare-CDN-Cache-Control', 'private, max-age=300');
  } else {
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
  }
  if (!dev)
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return response;
}
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|icons/|manifest.json|sw.js|offline.html|favicon.ico|.*\\.woff2$).*)',
  ],
};
