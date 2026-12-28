/**
 * The tinyasr worker: types and the one factory that starts it.
 *
 * The worker itself is a plain static file (`public/voice/asr-worker.js`), not
 * a bundled module: what ships is exactly what runs, and `worker-src 'self'`
 * allows it without a blob URL or `Function.prototype.toString()`. The engine
 * (`ahmadjon09/tinyasr`, GPL-3.0) streams 16 kHz PCM in and JSON events out,
 * so the main thread keeps painting the form while inference runs.
 *
 * Assets (all fetched once by the worker, then cached on the device):
 * - `web/tinyasr.wasm` — the engine (~0.9 MB);
 * - `models/silero_vad.onnx.gz` — speech detector it loads with the model;
 * - `models/uz.tzf.gz` — the Uzbek model (~33 MB, the bulk of the download).
 * They come from the one third-party origin the CSP allows for voice
 * (`VOICE_MODEL_ORIGIN`), and they are stored in the Cache API, so a session
 * after the first download is fully offline.
 */

/** Message the main thread sends to the worker. */
export interface TinyAsrInitMessage {
  type: 'init';
  wasmUrl: string;
  vadUrl: string;
  modelUrl: string;
  /** Which of the model's languages to recognize (`uz-Latn`, `uz-Cyrl`, …). */
  language: string;
  /** Domain words to bias decoding towards (device and accessory names). */
  context?: string;
  modelCacheName: string;
  engineCacheName: string;
}
export interface TinyAsrAudioMessage {
  type: 'audio';
  samples: Float32Array;
}
export type TinyAsrRequest =
  | TinyAsrInitMessage
  | TinyAsrAudioMessage
  | { type: 'start'; language: string }
  | { type: 'stop' }
  | { type: 'cancel' }
  | { type: 'dispose' };

/** Message the worker sends back. */
export type TinyAsrReply =
  | { type: 'progress'; progress: number }
  | { type: 'ready' }
  | { type: 'events'; events: unknown[] }
  | { type: 'finished'; events: unknown[] }
  | { type: 'error'; message: string; code?: string };

export const TINYASR_WORKER_PATH = '/voice/asr-worker.js';
/** Bumped together with the file: a stale worker in the HTTP cache is a bug that looks like "nothing happens". */
export const TINYASR_WORKER_URL = `${TINYASR_WORKER_PATH}?v=11`;

export function createTinyAsrWorker(): Worker {
  // A module worker: the file is plain ES2020 and must not be parsed as a
  // classic script (it uses `??=`, optional chaining and top-level awaits in
  // spirit, even though it stays inside async functions).
  return new Worker(TINYASR_WORKER_URL, { type: 'module', name: 'tinyasr' });
}
