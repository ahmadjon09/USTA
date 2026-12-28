/**
 * Legacy Transformers.js/Whisper asset policy, kept for older clients and the
 * permissive fallback. The current web recognizer is TinyASR; its pinned model,
 * VAD and WASM URLs live in `lib/client/tinyasr-store.ts` and are fetched from
 * `VOICE_MODEL_ORIGIN`, not through these routes.
 *
 * The routes below remain useful independently:
 *
 * - **Legacy model files** — `davron112/whisper-tiny-uz-onnx` is reachable as
 *   `/api/ai/model/<repo>/<file>`, an allowlisted same-origin proxy of the
 *   public Hugging Face repository.
 * - **Legacy runtime** — Transformers.js and ONNX Runtime WASM are served as
 *   `/asr/<version>/<file>` from the pinned npm package. `npm run
 *   asr:prepare` can vendor those files into `public/asr/<version>/` instead.
 *
 * Do not use this module to describe or validate the active TinyASR asset
 * flow. Keep `ASR_TRANSFORMERS_VERSION` in sync with `scripts/prepare-asr.mjs`
 * only because the legacy runtime path includes that version.
 */
export const ASR_TRANSFORMERS_VERSION = '3.5.2';

/** npm package whose browser build runs in the ASR worker. */
export const ASR_TRANSFORMERS_PACKAGE = '@huggingface/transformers';
/** CDN the runtime proxy reads from (browser never talks to it directly). */
export const ASR_RUNTIME_HOST = 'https://cdn.jsdelivr.net';

/** Public Hugging Face repo converted for Transformers.js (source of truth). */
export const ASR_MODEL_REPO = 'davron112/whisper-tiny-uz-onnx';
/** Upstream host for the model proxy. Only public, read-only model files. */
export const ASR_UPSTREAM_HOST = 'https://huggingface.co';

/**
 * Same-origin prefix Transformers.js resolves model files against. It becomes
 * `env.localModelPath` in the ASR worker, and the model id is appended to it
 * (`/api/ai/model/davron112/whisper-tiny-uz-onnx/config.json`).
 */
export const ASR_MODEL_PATH = '/api/ai/model/';

/** Directory of the Transformers.js runtime + ONNX Runtime wasm. */
export const ASR_RUNTIME_DIR = `/asr/${ASR_TRANSFORMERS_VERSION}/`;
/**
 * Self-contained browser ESM build of Transformers.js — the file the package's
 * `jsdelivr` field points at (`dist/transformers.min.js`), with ONNX Runtime
 * inlined. `dist/transformers.web.min.js` is *not* usable here: it keeps
 * `onnxruntime-web` as a bare import that only a bundler can resolve.
 */
export const ASR_RUNTIME_FILE = 'transformers.min.js';
export const ASR_RUNTIME_URL = ASR_RUNTIME_DIR + ASR_RUNTIME_FILE;
/** ONNX Runtime wasm binary (and its pthread glue) requested next to the runtime. */
export const ASR_WASM_BASENAME = 'ort-wasm-simd-threaded.jsep';
export const ASR_WASM_FILES = [`${ASR_WASM_BASENAME}.wasm`, `${ASR_WASM_BASENAME}.mjs`] as const;
/** Every file the runtime proxy will serve: the bundle plus the wasm pair. */
export const ASR_RUNTIME_FILES = [ASR_RUNTIME_FILE, ...ASR_WASM_FILES] as const;

/**
 * One year: model and runtime files never change for a given model id or
 * version, and both are part of the URL, so nothing stale can be served.
 */
export const ASR_CACHE_SECONDS = 31_536_000;

/**
 * Files the model proxy is willing to forward: model metadata and graphs only
 * (`.json`, `.txt`, `.jinja`, `.onnx`) somewhere inside the pinned repo.
 * Binaries, archives, scripts and anything outside `ASR_MODEL_REPO` are a 404,
 * as is any `..` / `.` / empty path segment — the checks in
 * `resolveAsrModelFile` keep this from being an open proxy.
 */
const MODEL_FILE_PATTERN = /^[a-z0-9_][a-z0-9_.\-/]*\.(?:json|txt|onnx|jinja)$/i;
const MODEL_PATH_MAX_LENGTH = 200;

export interface AsrAsset {
  /** Exact upstream URL to fetch. */
  upstreamUrl: string;
  contentType: string;
  /** Response cache lifetime in seconds. */
  cacheSeconds: number;
}

/**
 * Maps the model proxy's path segments to an upstream model file, or `null`
 * when the request is not an allowlisted model file of `ASR_MODEL_REPO`.
 *
 * Pure and dependency-free on purpose: it is the security boundary of the
 * proxy, so it is unit tested without a network or a worker.
 */
export function resolveAsrModelFile(segments: readonly string[]): AsrAsset | null {
  const requested = segments.join('/');
  if (requested.length > MODEL_PATH_MAX_LENGTH) return null;
  const prefix = `${ASR_MODEL_REPO}/`;
  if (!requested.startsWith(prefix)) return null;
  const file = requested.slice(prefix.length);
  if (!MODEL_FILE_PATTERN.test(file)) return null;
  if (file.split('/').some((segment) => !segment || segment === '.' || segment === '..'))
    return null;
  return {
    upstreamUrl: `${ASR_UPSTREAM_HOST}/${ASR_MODEL_REPO}/resolve/main/${file}`,
    contentType: file.endsWith('.onnx')
      ? 'application/octet-stream'
      : file.endsWith('.json')
        ? 'application/json'
        : 'text/plain; charset=utf-8',
    cacheSeconds: ASR_CACHE_SECONDS,
  };
}

/**
 * Maps runtime proxy segments (`/asr/<version>/<file>`) to the pinned npm
 * package on the CDN. Only the three known files of one exact version exist;
 * anything else is a 404, so this cannot be used to fetch arbitrary URLs.
 */
export function resolveAsrRuntimeFile(
  version: string,
  segments: readonly string[],
): AsrAsset | null {
  if (version !== ASR_TRANSFORMERS_VERSION) return null;
  const file = segments.join('/');
  if (!(ASR_RUNTIME_FILES as readonly string[]).includes(file)) return null;
  return {
    upstreamUrl:
      `${ASR_RUNTIME_HOST}/npm/${ASR_TRANSFORMERS_PACKAGE}@${ASR_TRANSFORMERS_VERSION}/dist/` +
      file,
    contentType: file.endsWith('.wasm')
      ? 'application/wasm'
      : file.endsWith('.mjs') || file.endsWith('.js')
        ? 'text/javascript; charset=utf-8'
        : 'application/octet-stream',
    cacheSeconds: ASR_CACHE_SECONDS,
  };
}
