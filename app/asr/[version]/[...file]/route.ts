import { resolveAsrRuntimeFile } from '@/lib/asr-model';
import { streamAsrAsset } from '@/lib/server/asr-asset';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_FOUND = {
  status: 404,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
} as const;

/**
 * Same-origin runtime for the on-device ASR worker: Transformers.js and the
 * ONNX Runtime wasm binary at `/asr/<version>/<file>`.
 *
 * The browser used to import the runtime from cdn.jsdelivr.net, which the CSP
 * blocks (`script-src` has no host allowlist under `strict-dynamic`), and the
 * wasm fetch was blocked by `connect-src 'self'`. Serving both from our origin
 * fixes that, and the version in the path makes them immutable.
 *
 * Only the three files of the pinned version exist (`resolveAsrRuntimeFile`).
 * A deployment that prefers to hold the bytes itself can run
 * `npm run asr:prepare`: static files are answered before this route.
 */
async function serveRuntimeFile(
  request: Request,
  context: { params: Promise<{ version?: string; file?: string[] }> },
) {
  const { version, file } = await context.params;
  const target = resolveAsrRuntimeFile(version ?? '', file ?? []);
  if (!target) return new Response(null, NOT_FOUND);
  return streamAsrAsset(request, target);
}

export const GET = serveRuntimeFile;
export const HEAD = serveRuntimeFile;
