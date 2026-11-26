import { NextResponse, type NextRequest } from 'next/server';
import {
  allowedCorsOrigin,
  gateApiRequest,
  isPublicApi,
  LEGACY_SESSION_COOKIES,
  PRODUCTION_SESSION_COOKIE,
} from '@/lib/security-policy';
import { TOPICS_ORIGIN } from '@/lib/topics';

function apiDenied(request: NextRequest, message: string, code: string) {
  const response = NextResponse.json(
    { error: message, code },
    {
      status: 403,
      headers: {
        'Cache-Control': 'private, no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    },
  );
  const origin = allowedCorsOrigin(request);
  if (origin) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

export function middleware(request: NextRequest) {
  const dev = process.env.NODE_ENV !== 'production';
  const pathname = request.nextUrl.pathname;
  // Production API is closed except the customer page and login/logout.
  // workers.dev and every other host get 403 before the route runs. The
  // feed origin is allowed only on the routes enumerated in the gate.
  if (!dev && pathname.startsWith('/api/')) {
    const gate = gateApiRequest(request);
    if (!gate.ok) return apiDenied(request, gate.message, gate.code);
    const method = request.method.toUpperCase();
    if (!['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'].includes(method))
      return apiDenied(request, 'So‘rov manbasi ruxsat etilmagan', 'FORBIDDEN');
    if (!isPublicApi(pathname, method)) {
      const session = request.cookies.get(PRODUCTION_SESSION_COOKIE)?.value;
      if (!session || session.length < 20)
        return apiDenied(request, 'Avval tizimga kiring', 'UNAUTHENTICATED');
    }
  }
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const csp = [
    "default-src 'self'",
    dev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://i.ibb.co",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? ' ws: wss:' : ' wss://xolt.uz wss://www.xolt.uz'}`,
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
  // Retired session cookie names are never trusted; drop them as soon as we
  // see them so an old login cannot linger on a shared computer.
  for (const name of LEGACY_SESSION_COOKIES) {
    if (!request.cookies.has(name)) continue;
    response.cookies.set(name, '', {
      httpOnly: true,
      secure: !dev || name.startsWith('__Host-'),
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
  }
  // Images are immutable once uploaded (a replacement gets a new id), so they
  // can be cached per browser on the main app. Keep credentialed feed image
  // requests out of the cross-origin HTTP cache as well as the shell cache.
  const cacheableImage =
    (/^\/api\/images\/[^/]+$/.test(pathname) && request.headers.get('origin') !== TOPICS_ORIGIN) ||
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
    '/((?!_next/static|_next/image|topics(?:/|$)|icons/|manifest.json|sw.js|offline.html|favicon.ico|.*\\.woff2$).*)',
  ],
};
