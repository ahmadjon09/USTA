// Cloudflare Pages Advanced Mode: static assets on Pages, dynamic Next routes
// and APIs on the service-bound OpenNext Worker. Keep both on ONE public origin.
const CORE = new Set(['/manifest.json', '/sw.js', '/offline.html']);
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (
      pathname.startsWith('/_next/static/') ||
      pathname.startsWith('/icons/') ||
      CORE.has(pathname)
    ) {
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      if (pathname.startsWith('/_next/static/'))
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      else if (pathname === '/sw.js') {
        headers.set('Cache-Control', 'no-store');
        headers.set('Service-Worker-Allowed', '/');
      }
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(response.body, { status: response.status, headers });
    }
    return env.APP.fetch(request);
  },
};
