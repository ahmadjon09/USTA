import 'server-only';
import { runtimeEnv, isDemo } from './env';
import { assert } from './errors';
import { safeImgbbUrl } from './security';
export function sniffImage(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10') return 'image/png';
  if (
    new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' &&
    new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}
export async function uploadToImgbb(
  bytes: Uint8Array,
  mime: string,
  name: string,
): Promise<string> {
  const key = runtimeEnv().IMGBB_API_KEY;
  assert(key, 503, 'imgbb ulanmagan. Serverda IMGBB_API_KEY ni sozlang.', 'UPLOAD_NOT_CONFIGURED');
  const body = new FormData();
  body.set('key', key);
  body.set('image', new Blob([bytes as BlobPart], { type: mime }), name);
  body.set('name', name);
  const response = await fetch('https://api.imgbb.com/1/upload', {
    method: 'POST',
    body,
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  assert(response.ok, 502, 'Rasm serveriga yuklab bo‘lmadi');
  const result = (await response.json()) as { success?: boolean; data?: { url?: string } };
  const url = result.data?.url;
  assert(result.success && url && safeImgbbUrl(url), 502, 'Rasm serveridan noto‘g‘ri javob');
  return url;
}
