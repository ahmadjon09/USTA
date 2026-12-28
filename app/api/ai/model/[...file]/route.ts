import { resolveAsrModelFile } from '@/lib/asr-model';
import { streamAsrAsset } from '@/lib/server/asr-asset';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOT_FOUND = {
  status: 404,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
} as const;

/**
 * Same-origin proxy for the on-device Uzbek ASR model
 * (`davron112/whisper-tiny-uz-onnx`), used by the Transformers.js worker.
 *
 * Only the allowlisted files of that one public repo are reachable
 * (`resolveAsrModelFile`), and the browser caches them for good, so the ~60 MB
 * is downloaded once per device.
 */
async function serveModelFile(request: Request, context: { params: Promise<{ file?: string[] }> }) {
  const { file } = await context.params;
  const target = resolveAsrModelFile(file ?? []);
  if (!target) return new Response(null, NOT_FOUND);
  return streamAsrAsset(request, target);
}

export const GET = serveModelFile;
export const HEAD = serveModelFile;
