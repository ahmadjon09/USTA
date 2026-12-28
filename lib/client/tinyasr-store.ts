import { readLocal, writeLocal } from './storage';

/**
 * Uzbek on-device ASR model catalog backed by ahmadjon09/tinyasr.
 *
 * The upstream repository ships a single quantized INT4 model (`models/uz.tzf.gz`,
 * ~32.6 MiB gzipped) that supports all three Uzbek script variants:
 *   - Latin   (Lotin)
 *   - Cyrillic (Kirill)
 *   - Mixed   (Aralash)
 *
 * Users pick their preferred script, download the model once, and it is cached
 * on the device using the browser Cache API so subsequent sessions run offline
 * without re-downloading. Only transcribed text is ever sent to the server.
 */

export type UzbekScriptMode = 'latn' | 'cyrl' | 'mixed';

export interface TinyAsrModelOption {
  id: UzbekScriptMode;
  labelUz: string;
  labelCyrl: string;
  descriptionUz: string;
  descriptionCyrl: string;
  /** Upstream model archive (same ~32.6 MiB archive covers all 3 scripts). */
  url: string;
  /** Expected compressed size in bytes (~34.2 MB / 32.6 MiB). */
  sizeBytes: number;
  sizeLabel: string;
}

export const TINYASR_CACHE_NAME = 'usta-tinyasr-models-v1';
export const TINYASR_SCRIPT_KEY = 'usta_tinyasr_script';
export const TINYASR_MODEL_URL =
  'https://github.com/ahmadjon09/tinyasr/raw/main/models/uz.tzf.gz';
export const TINYASR_MODEL_SIZE_BYTES = 34_192_850;
export const TINYASR_MODEL_SIZE_LABEL = '32.6 MB';

export const TINYASR_SCRIPT_OPTIONS: TinyAsrModelOption[] = [
  {
    id: 'latn',
    labelUz: 'Lotin (uz-latn)',
    labelCyrl: 'Лотин (uz-latn)',
    descriptionUz: 'Standart o‘zbek lotin yozuvi — shakllar va katalog uchun tavsiya etiladi.',
    descriptionCyrl: 'Стандарт ўзбек лотин ёзуви — шакллар ва каталог учун тавсия этилади.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_MODEL_SIZE_LABEL,
  },
  {
    id: 'cyrl',
    labelUz: 'Kirill (uz-cyrl)',
    labelCyrl: 'Кирилл (uz-cyrl)',
    descriptionUz: 'O‘zbek kirill yozuvida matn chiqaradi.',
    descriptionCyrl: 'Ўзбек кирилл ёзувида матн чиқаради.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_MODEL_SIZE_LABEL,
  },
  {
    id: 'mixed',
    labelUz: 'Aralash (uz-mixed)',
    labelCyrl: 'Аралаш (uz-mixed)',
    descriptionUz: 'Lotin, kirill va ruscha texnik atamalar aralash nutq uchun.',
    descriptionCyrl: 'Лотин, кирилл ва русча техник атамалар аралаш нутқ учун.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_MODEL_SIZE_LABEL,
  },
];

export function readTinyAsrScript(): UzbekScriptMode {
  const saved = readLocal(TINYASR_SCRIPT_KEY);
  if (saved === 'latn' || saved === 'cyrl' || saved === 'mixed') return saved;
  return 'latn';
}

export function writeTinyAsrScript(script: UzbekScriptMode): boolean {
  return writeLocal(TINYASR_SCRIPT_KEY, script);
}

export interface TinyAsrCacheStatus {
  cached: boolean;
  sizeBytes: number;
  url: string;
}

function cacheSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.caches !== 'undefined';
}

/** Checks whether the Uzbek tinyasr model archive is already cached on device. */
export async function getTinyAsrCacheStatus(
  url: string = TINYASR_MODEL_URL,
): Promise<TinyAsrCacheStatus> {
  if (!cacheSupported()) return { cached: false, sizeBytes: 0, url };
  try {
    const cache = await window.caches.open(TINYASR_CACHE_NAME);
    const match = await cache.match(url);
    if (!match) return { cached: false, sizeBytes: 0, url };
    const headerLen = Number(match.headers.get('content-length') ?? 0);
    if (headerLen > 0) return { cached: true, sizeBytes: headerLen, url };
    const blob = await match.clone().blob();
    return { cached: true, sizeBytes: blob.size, url };
  } catch {
    return { cached: false, sizeBytes: 0, url };
  }
}

/**
 * Downloads the Uzbek tinyasr model once and stores it in the browser Cache API.
 * Reports progress in `[0, 1]`. Safe to abort via `signal`.
 */
export async function downloadTinyAsrModel(
  onProgress?: (progress: number) => void,
  signal?: AbortSignal,
  url: string = TINYASR_MODEL_URL,
): Promise<TinyAsrCacheStatus> {
  if (!cacheSupported()) {
    throw new Error('Browser Cache API is not available in this environment');
  }
  const response = await fetch(url, { signal, mode: 'cors' });
  if (!response.ok) {
    throw new Error(`Model download failed (HTTP ${response.status})`);
  }

  const contentLength =
    Number(response.headers.get('content-length') ?? 0) || TINYASR_MODEL_SIZE_BYTES;
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress?.(Math.min(1, received / contentLength));
      }
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer());
    chunks.push(buffer);
    received = buffer.byteLength;
    onProgress?.(1);
  }

  const blob = new Blob(chunks as BlobPart[], { type: 'application/gzip' });
  const cache = await window.caches.open(TINYASR_CACHE_NAME);
  await cache.put(
    url,
    new Response(blob, {
      status: 200,
      headers: {
        'content-type': 'application/gzip',
        'content-length': String(blob.size),
      },
    }),
  );
  onProgress?.(1);
  return { cached: true, sizeBytes: blob.size, url };
}

/** Removes the cached model from device storage. */
export async function deleteTinyAsrModel(url: string = TINYASR_MODEL_URL): Promise<boolean> {
  if (!cacheSupported()) return false;
  try {
    const cache = await window.caches.open(TINYASR_CACHE_NAME);
    return await cache.delete(url);
  } catch {
    return false;
  }
}

export function formatModelBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}
