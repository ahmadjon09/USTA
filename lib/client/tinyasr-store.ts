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
/** Wasm module + Silero VAD live here (small, versioned, purgeable). */
export const TINYASR_ENGINE_CACHE_NAME = 'usta-tinyasr-engine-v1';
export const TINYASR_SCRIPT_KEY = 'usta_tinyasr_script';
/**
 * Direct raw URL (no redirect through github.com). Its origin is the single
 * third-party host allowed by `connect-src` (`VOICE_MODEL_ORIGIN` in
 * `lib/security-policy.ts`); the old github.com URL redirected here and was
 * blocked by CSP on both hops. Keep the two in sync — a test checks that
 * this URL's origin matches the CSP allowlist.
 *
 * Everything the recognizer needs comes from this one place: the model below,
 * the WebAssembly engine (`lib/client/tinyasr-worker.ts`) and the Silero VAD
 * it pairs with. All three are cached on the device, so a session after the
 * first download never touches the network again.
 */
export const TINYASR_REVISION = '39021c5372df3d311c9968583c60331e03ab097b';
export const TINYASR_RAW_BASE = `https://raw.githubusercontent.com/ahmadjon09/tinyasr/${TINYASR_REVISION}`;
/** Previous mutable URLs are cache aliases, not the source of a new download by default. */
export const TINYASR_LEGACY_RAW_BASE = 'https://raw.githubusercontent.com/ahmadjon09/tinyasr/main';
export const TINYASR_MODEL_URL = `${TINYASR_RAW_BASE}/models/uz.tzf.gz`;
/** Single-thread WebAssembly build: works without COOP/COEP or SharedArrayBuffer. */
export const TINYASR_WASM_URL = `${TINYASR_RAW_BASE}/web/tinyasr.wasm`;
/** Optional threaded build, used only after the worker verifies isolation. */
export const TINYASR_THREADED_WASM_URL = `${TINYASR_RAW_BASE}/web/tinyasr-mt.wasm`;
/** Same-origin helper used only by the optional threaded build. */
export const TINYASR_HELPER_URL = '/voice/asr-helper.js?v=12';
/** Silero VAD (MIT), required by `tinyasr_load`: it finds the speech in the audio. */
export const TINYASR_VAD_URL = `${TINYASR_RAW_BASE}/models/silero_vad.onnx.gz`;

/**
 * Language codes of the Uzbek model (`tinyasr_lang`): one recognition runs in
 * exactly one of them, and picking the right one is what makes the transcript
 * come out in the script the office actually types in.
 */
export const TINYASR_LANGS = {
  latn: 'uz-Latn',
  cyrl: 'uz-Cyrl',
  mixed: 'uz-Latin-Russian',
} as const;

/** The tinyasr language code for the script chosen in Settings. */
export function tinyasrLanguage(script: UzbekScriptMode): string {
  return TINYASR_LANGS[script] ?? TINYASR_LANGS.latn;
}
/** Pre-revision URLs; devices that cached these keep working through migration. */
export const TINYASR_LEGACY_WASM_URL = `${TINYASR_LEGACY_RAW_BASE}/web/tinyasr.wasm`;
export const TINYASR_LEGACY_VAD_URL = `${TINYASR_LEGACY_RAW_BASE}/models/silero_vad.onnx.gz`;
export const TINYASR_LEGACY_MODEL_URL = `${TINYASR_LEGACY_RAW_BASE}/models/uz.tzf.gz`;
export const TINYASR_LEGACY_GITHUB_MODEL_URL =
  'https://github.com/ahmadjon09/tinyasr/raw/main/models/uz.tzf.gz';
export const TINYASR_MODEL_SIZE_BYTES = 34_192_850;
export const TINYASR_MODEL_SIZE_LABEL = '32.6 MB';
/** Engine + VAD (`usta-tinyasr-engine-v1`): the wasm module and Silero VAD. */
export const TINYASR_ENGINE_SIZE_BYTES = 885_977 + 1_936_861;
export const TINYASR_ENGINE_SIZE_LABEL = '2.7 MB';
/** What the settings button really downloads: the model, the engine and the VAD. */
export const TINYASR_TOTAL_SIZE_LABEL = '35.3 MB';

export const TINYASR_SCRIPT_OPTIONS: TinyAsrModelOption[] = [
  {
    id: 'latn',
    labelUz: 'Lotin (uz-latn)',
    labelCyrl: 'Лотин (uz-latn)',
    descriptionUz: 'Standart o‘zbek lotin yozuvi — shakllar va katalog uchun tavsiya etiladi.',
    descriptionCyrl: 'Стандарт ўзбек лотин ёзуви — шакллар ва каталог учун тавсия этилади.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_TOTAL_SIZE_LABEL,
  },
  {
    id: 'cyrl',
    labelUz: 'Kirill (uz-cyrl)',
    labelCyrl: 'Кирилл (uz-cyrl)',
    descriptionUz: 'O‘zbek kirill yozuvida matn chiqaradi.',
    descriptionCyrl: 'Ўзбек кирилл ёзувида матн чиқаради.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_TOTAL_SIZE_LABEL,
  },
  {
    id: 'mixed',
    labelUz: 'Aralash (uz-mixed)',
    labelCyrl: 'Аралаш (uz-mixed)',
    descriptionUz: 'Lotin, kirill va ruscha texnik atamalar aralash nutq uchun.',
    descriptionCyrl: 'Лотин, кирилл ва русча техник атамалар аралаш нутқ учун.',
    url: TINYASR_MODEL_URL,
    sizeBytes: TINYASR_MODEL_SIZE_BYTES,
    sizeLabel: TINYASR_TOTAL_SIZE_LABEL,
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

function modelCacheKeys(url: string): string[] {
  return url === TINYASR_MODEL_URL
    ? [url, TINYASR_LEGACY_MODEL_URL, TINYASR_LEGACY_GITHUB_MODEL_URL]
    : [url];
}

/** Size of one cache entry, from `content-length` when the browser kept it. */
async function entrySize(entry: Response | undefined): Promise<number> {
  if (!entry) return 0;
  const headerLen = Number(entry.headers.get('content-length') ?? 0);
  if (headerLen > 0) return headerLen;
  return (await entry.clone().blob()).size;
}

async function firstEntrySize(cache: Cache, urls: readonly string[]): Promise<number> {
  for (const url of urls) {
    const entry = await cache.match(url);
    if (entry) return entrySize(entry);
  }
  return 0;
}

/**
 * How much of the recognizer is already on this device. `cached` means the
 * model archive is there; `sizeBytes` also counts the engine and the VAD, so
 * the number the settings card shows is what clearing it frees.
 */
export async function getTinyAsrCacheStatus(
  url: string = TINYASR_MODEL_URL,
): Promise<TinyAsrCacheStatus> {
  if (!cacheSupported()) return { cached: false, sizeBytes: 0, url };
  // A model downloaded before the URL moved to the raw host stays valid:
  // it is the same archive, only the cache key changed.
  const candidates = modelCacheKeys(url);
  try {
    const engine = await window.caches.open(TINYASR_ENGINE_CACHE_NAME);
    const wasmBytes = await firstEntrySize(engine, [TINYASR_WASM_URL, TINYASR_LEGACY_WASM_URL]);
    const vadBytes = await firstEntrySize(engine, [TINYASR_VAD_URL, TINYASR_LEGACY_VAD_URL]);
    const engineBytes = wasmBytes + vadBytes;
    const cache = await window.caches.open(TINYASR_CACHE_NAME);
    for (const candidate of candidates) {
      const bytes = await entrySize(await cache.match(candidate));
      if (bytes > 0)
        return {
          cached: wasmBytes > 0 && vadBytes > 0,
          sizeBytes: bytes + engineBytes,
          url: candidate,
        };
    }
    return { cached: false, sizeBytes: engineBytes, url };
  } catch {
    return { cached: false, sizeBytes: 0, url };
  }
}

/** Fetches one engine file into the engine cache; a failure is not fatal. */
async function cacheEngineAsset(
  cache: Cache,
  url: string,
  legacyUrl: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    // Either the current or pre-revision entry is sufficient; do not download a
    // second copy merely because the URL was pinned to an immutable revision.
    if ((await cache.match(url)) || (await cache.match(legacyUrl))) return;
    const response = await fetch(url, { mode: 'cors', credentials: 'omit', signal });
    if (!response.ok) return;
    await cache.put(url, response.clone());
  } catch (error) {
    if (signal?.aborted) throw error;
    // Offline or storage full: the worker downloads it on the first hold.
  }
}

/**
 * Downloads the Uzbek tinyasr model once and stores it in the browser Cache API,
 * together with the wasm engine and the VAD it runs with, so the first hold is
 * offline too. Reports progress in `[0, 1]`. Safe to abort via `signal`.
 */
export async function downloadTinyAsrModel(
  onProgress?: (progress: number) => void,
  signal?: AbortSignal,
  url: string = TINYASR_MODEL_URL,
): Promise<TinyAsrCacheStatus> {
  if (!cacheSupported()) {
    throw new Error('Browser Cache API is not available in this environment');
  }
  const existingCache = await window.caches.open(TINYASR_CACHE_NAME);
  const existingEngine = await window.caches.open(TINYASR_ENGINE_CACHE_NAME);
  let cachedModel: Response | undefined;
  let cachedModelUrl = url;
  for (const candidate of modelCacheKeys(url)) {
    cachedModel = await existingCache.match(candidate);
    if (cachedModel) {
      cachedModelUrl = candidate;
      break;
    }
  }
  const cachedWasm =
    (await existingEngine.match(TINYASR_WASM_URL)) ||
    (await existingEngine.match(TINYASR_LEGACY_WASM_URL));
  const cachedVad =
    (await existingEngine.match(TINYASR_VAD_URL)) ||
    (await existingEngine.match(TINYASR_LEGACY_VAD_URL));
  if (cachedModel && cachedWasm && cachedVad) {
    const sizeBytes =
      (await entrySize(cachedModel)) + (await entrySize(cachedWasm)) + (await entrySize(cachedVad));
    onProgress?.(1);
    return { cached: true, sizeBytes, url: cachedModelUrl };
  }

  // A cached model is still useful when only the small engine/VAD files are
  // missing. Do not download the 34 MB archive a second time just to finish
  // the recognizer. Legacy URLs are cache aliases, never mutable downloads.
  let modelBytes = cachedModel ? await entrySize(cachedModel) : 0;
  let modelCached = Boolean(cachedModel);
  if (!cachedModel) {
    const response = await fetch(url, { signal, mode: 'cors' });
    if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status})`);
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
      chunks.push(new Uint8Array(await response.arrayBuffer()));
      onProgress?.(1);
    }
    const blob = new Blob(chunks as BlobPart[], { type: 'application/gzip' });
    modelBytes = blob.size;
    modelCached = true;
    await existingCache.put(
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
  }

  // The recognizer also needs its engine and VAD. A failed engine download is
  // not fatal to an online session (the worker retries it), but it must not be
  // reported as a complete offline cache.
  try {
    await cacheEngineAsset(existingEngine, TINYASR_WASM_URL, TINYASR_LEGACY_WASM_URL, signal);
    await cacheEngineAsset(existingEngine, TINYASR_VAD_URL, TINYASR_LEGACY_VAD_URL, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  const wasm =
    (await existingEngine.match(TINYASR_WASM_URL)) ||
    (await existingEngine.match(TINYASR_LEGACY_WASM_URL));
  const vad =
    (await existingEngine.match(TINYASR_VAD_URL)) ||
    (await existingEngine.match(TINYASR_LEGACY_VAD_URL));
  const engineBytes = (wasm ? await entrySize(wasm) : 0) + (vad ? await entrySize(vad) : 0);
  const complete = modelCached && Boolean(wasm && vad);
  onProgress?.(complete ? 1 : 0.99);
  return { cached: complete, sizeBytes: modelBytes + engineBytes, url: cachedModelUrl };
}

/**
 * Removes the recognizer from device storage: the model (current and legacy
 * keys) and the engine cache, which together are what the card counts.
 */
export async function deleteTinyAsrModel(url: string = TINYASR_MODEL_URL): Promise<boolean> {
  if (!cacheSupported()) return false;
  try {
    const cache = await window.caches.open(TINYASR_CACHE_NAME);
    const candidates = modelCacheKeys(url);
    let removed = false;
    for (const candidate of candidates) removed = (await cache.delete(candidate)) || removed;
    if (await window.caches.delete(TINYASR_ENGINE_CACHE_NAME)) removed = true;
    return removed;
  } catch {
    return false;
  }
}

export function formatModelBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}
