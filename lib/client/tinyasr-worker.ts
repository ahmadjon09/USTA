/**
 * The tinyasr worker protocol and its same-origin static-file factory.
 *
 * The worker is intentionally not bundled: what ships is exactly what runs.
 * It is a classic script (it has no imports), which also avoids module-worker
 * differences in older Safari. Inference stays off the main thread.
 */

/** Message the main thread sends to the worker. */
export interface TinyAsrInitMessage {
  type: 'init';
  wasmUrl: string;
  vadUrl: string;
  modelUrl: string;
  /** Previous URLs used only as offline cache aliases, never as mutable downloads. */
  fallbackWasmUrl?: string;
  fallbackVadUrl?: string;
  fallbackModelUrl?: string;
  /** Optional threaded engine/helper; the worker falls back to wasmUrl on failure. */
  threadedWasmUrl?: string;
  helperUrl?: string;
  preferThreads?: boolean;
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
  /** Identifies the recording; stale audio/events are ignored by both sides. */
  sessionId?: number;
}
export type TinyAsrRequest =
  | TinyAsrInitMessage
  | TinyAsrAudioMessage
  | { type: 'start'; language: string; sessionId?: number }
  | { type: 'stop'; sessionId?: number }
  | { type: 'cancel'; sessionId?: number }
  | { type: 'dispose' };

/** Message the worker sends back. */
export type TinyAsrReply =
  | { type: 'progress'; progress: number }
  | {
      type: 'ready';
      apiVersion?: number;
      chunkMs?: number;
      threaded?: boolean;
    }
  | { type: 'events'; events: unknown[]; sessionId?: number }
  | { type: 'finished'; events: unknown[]; sessionId?: number }
  | { type: 'error'; message: string; code?: string; sessionId?: number };

export const TINYASR_WORKER_PATH = '/voice/asr-worker.js';
/** Bumped together with the file: a stale worker in the HTTP cache is a bug that looks like "nothing happens". */
export const TINYASR_WORKER_URL = `${TINYASR_WORKER_PATH}?v=12`;

export function createTinyAsrWorker(): Worker {
  // No import/export or top-level await is used by the static worker, so a
  // classic worker is the most compatible and CSP-friendly choice.
  return new Worker(TINYASR_WORKER_URL, { name: 'tinyasr' });
}
