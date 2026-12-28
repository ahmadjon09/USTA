import 'server-only';
import type { AsrAsset } from '@/lib/asr-model';

const NO_STORE: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

/**
 * Streams one allowlisted on-device ASR asset (model file or runtime file)
 * through this app's own origin.
 *
 * Why a proxy instead of letting the browser call the source directly:
 *
 * - **CSP.** `connect-src 'self'` stays as strict as it is; huggingface.co and
 *   the CDN were blocked by it, which is exactly why voice input died with
 *   `Refused to connect`.
 * - **Speed.** No CORS preflight, no redirect chain to an expiring download
 *   URL, HTTP/2 over a connection the page already has, a year-long immutable
 *   cache in the browser and (on Cloudflare) an edge copy shared by every
 *   device in the colo instead of one upstream download per device.
 * - **Offline afterwards.** The model lands in the browser Cache API, so later
 *   holds work without a network at all.
 *
 * The upstream URL always comes from a pure resolver in `lib/asr-model.ts`
 * (fixed hosts, allowlisted paths), never from the request.
 */
export async function streamAsrAsset(request: Request, target: AsrAsset): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetch(target.upstreamUrl, {
      // Never let Next's data cache hold a multi-megabyte binary; the browser
      // cache and the Cloudflare edge cache are the two layers that matter.
      cache: 'no-store',
      redirect: 'follow',
      headers: { accept: '*/*' },
      // Cloudflare-only hint, ignored by every other runtime. Immutable
      // content, so a year at the edge is safe and makes later devices fast.
      cf: { cacheEverything: true, cacheTtl: target.cacheSeconds },
    } as RequestInit);
  } catch {
    return new Response(
      JSON.stringify({ error: 'Model manbasi javob bermadi', code: 'ASR_UPSTREAM' }),
      { status: 502, headers: { ...NO_STORE, 'Content-Type': 'application/json' } },
    );
  }

  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    // 404 has meaning for Transformers.js (it probes optional files), so it is
    // forwarded as-is; any other upstream failure is reported as a gateway error.
    return new Response(null, { status: upstream.status === 404 ? 404 : 502, headers: NO_STORE });
  }

  const headers = new Headers({
    'Content-Type': target.contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': `public, max-age=${target.cacheSeconds}, immutable`,
  });
  const length = upstream.headers.get('content-length');
  if (length) headers.set('Content-Length', length);

  if (request.method === 'HEAD') {
    await upstream.body?.cancel().catch(() => {});
    return new Response(null, { status: 200, headers });
  }
  return new Response(upstream.body, { status: 200, headers });
}
