// Cloudflare Pages Advanced Mode: static assets on Pages, dynamic Next routes
// and APIs on the service-bound OpenNext Worker. Keep both on ONE public origin.
const CORE = new Set(['/manifest.json', '/sw.js', '/offline.html']);
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const voice = pathname.startsWith('/voice/');
    if (
      pathname.startsWith('/_next/static/') ||
      pathname.startsWith('/icons/') ||
      voice ||
      CORE.has(pathname)
    ) {
      // Pages exposes ASSETS for static files. The fallback keeps older local
      // Pages harnesses usable; production should always provide ASSETS.
      const response = voice && !env.ASSETS
        ? await env.APP.fetch(request)
        : await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      if (pathname.startsWith('/_next/static/'))
        headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      else if (voice) {
        headers.set('Cache-Control', 'no-cache');
        if (pathname.endsWith('.js'))
          headers.set('Content-Type', 'text/javascript; charset=utf-8');
      } else if (pathname === '/sw.js') {
        headers.set('Cache-Control', 'no-store');
        headers.set('Service-Worker-Allowed', '/');
      }
      headers.set('X-Content-Type-Options', 'nosniff');
      if (voice && env.TINYASR_ENABLE_THREADS === '1') {
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      }
      return new Response(response.body, { status: response.status, headers });
    }
    const response = await env.APP.fetch(request);
    const isolate = env.TINYASR_ENABLE_THREADS === '1';
    if (!isolate) return response;
    // Dynamic documents and APIs pass through the app worker. Static voice
    // files are handled above, so their asset-layer headers are not lost.
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
