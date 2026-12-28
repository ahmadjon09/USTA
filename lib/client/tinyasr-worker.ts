/**
 * tinyasr WebAssembly worker.
 *
 * The upstream engine (`ahmadjon09/tinyasr`, GPL-3.0) is a quantized INT4
 * streaming recognizer with Silero VAD and an end-of-turn head built in: audio
 * goes in 16 kHz mono chunks, JSON events come out while the user is still
 * speaking. This worker is the only place that touches the wasm module, so the
 * main thread keeps painting the form while inference runs.
 *
 * The body is a plain function serialized with `toString()` and loaded from a
 * Blob URL — the same constraint as `asr-worker.ts`: Turbopack serves
 * `new URL(..., import.meta.url)` worker entries as raw assets the browser
 * cannot execute, so no TS-only syntax may appear inside. Anything testable
 * (event merging, text joining) lives in `tinyasr-transcript.ts` on the client
 * side instead.
 *
 * Assets (all fetched once, then cached on the device):
 * - `web/tinyasr.wasm` — the engine (SIMD128 baseline build, ~0.9 MB);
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

export function tinyAsrWorkerMain() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = self as any;
  const SAMPLE_RATE = 16_000;
  /** Speech heard before the model finished downloading is kept, up to this. */
  const MAX_BUFFERED_SAMPLES = SAMPLE_RATE * 120;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let ex: any = null;
  let asrModels = 0;
  let session = 0;
  let language = '';
  /** Bag of words the decoder prefers (`session_set_context`). */
  let context = '';
  /** Audio that arrived while the model was still loading. */
  let pending: Float32Array[] = [];
  let pendingSamples = 0;
  let initPromise: Promise<void> | null = null;
  let ready = false;

  const post = (message: unknown) => ctx.postMessage(message);
  const memory = () => new Uint8Array(ex.memory.buffer);

  function readString(pointer: number): string {
    if (!pointer) return '';
    const bytes = memory();
    let end = pointer;
    while (bytes[end]) end++;
    return new TextDecoder().decode(bytes.slice(pointer, end));
  }

  function put(bytes: Uint8Array): [number, number] {
    const pointer = ex.tinyasr_alloc(bytes.length);
    memory().set(bytes, pointer);
    return [pointer, bytes.length];
  }

  function putCString(text: string): [number, number] {
    return put(new TextEncoder().encode(`${text}\0`));
  }

  function withPcm<T>(samples: Float32Array, run: (pointer: number) => T): T {
    const pointer = ex.tinyasr_alloc(samples.length * 4);
    new Float32Array(ex.memory.buffer, pointer, samples.length).set(samples);
    try {
      return run(pointer);
    } finally {
      ex.tinyasr_dealloc(pointer, samples.length * 4);
    }
  }

  /** Cache-first download: the model is fetched once per device, not per session. */
  async function asset(url: string, cacheName: string): Promise<ArrayBuffer> {
    let cache: Cache | null = null;
    try {
      cache = await caches.open(cacheName);
      const hit = await cache.match(url);
      if (hit) return hit.arrayBuffer();
    } catch {
      cache = null;
    }
    const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) throw new Error(`Yuklab bo‘lmadi (HTTP ${response.status}): ${url}`);
    const total = Number(response.headers.get('content-length') ?? 0);
    const reader = response.body?.getReader();
    if (!reader) return response.arrayBuffer();
    const parts: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      parts.push(value);
      received += value.byteLength;
      if (total > 0) post({ type: 'progress', progress: Math.min(0.99, received / total) });
    }
    const buffer = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      buffer.set(part, offset);
      offset += part.byteLength;
    }
    if (cache) {
      try {
        await cache.put(
          url,
          new Response(buffer.slice(), {
            status: 200,
            headers: {
              'content-type': 'application/octet-stream',
              'content-length': String(buffer.byteLength),
            },
          }),
        );
      } catch {
        /* Storage full or blocked: the session still works from memory. */
      }
    }
    return buffer.buffer;
  }

  /** `.gz` bytes in, plain bytes out (a file that is not gzip passes through). */
  async function gunzip(buffer: ArrayBuffer): Promise<ArrayBuffer> {
    const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Bu brauzer siqilgan modelni ocholmaydi (DecompressionStream yo‘q).');
    }
    const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).arrayBuffer();
  }

  async function init(options: TinyAsrInitMessage) {
    const wasmBytes = await asset(options.wasmUrl, options.engineCacheName);
    const module = await WebAssembly.compile(wasmBytes);
    const instance = await WebAssembly.instantiate(module, {
      env: { now: () => performance.now() / 1000 },
    });
    ex = instance.exports;
    if (typeof ex.tinyasr_load !== 'function') throw new Error('tinyasr.wasm is not a recognizer');

    const [vadBuffer, modelBuffer] = await Promise.all([
      asset(options.vadUrl, options.engineCacheName).then(gunzip),
      asset(options.modelUrl, options.modelCacheName).then(gunzip),
    ]);
    const vad = put(new Uint8Array(vadBuffer));
    const model = put(new Uint8Array(modelBuffer));
    const error = ex.tinyasr_alloc(256);
    memory()[error] = 0;
    try {
      asrModels = ex.tinyasr_load(model[0], model[1], vad[0], vad[1], error, 256);
      const reason = readString(error);
      if (!asrModels) throw new Error(reason || 'Model yuklanmadi');
    } finally {
      ex.tinyasr_dealloc(model[0], model[1]);
      ex.tinyasr_dealloc(vad[0], vad[1]);
      ex.tinyasr_dealloc(error, 256);
    }
    language = options.language;
    context = options.context ?? '';
    ready = true;
    post({ type: 'progress', progress: 1 });
    post({ type: 'ready' });
    startSession();
  }

  function startSession() {
    stopSession();
    if (!asrModels) return;
    const code = putCString(language);
    const error = ex.tinyasr_alloc(512);
    memory()[error] = 0;
    try {
      session = ex.tinyasr_session_new(asrModels, code[0], ex.tinyasr_clock(), 1, 0, error, 512);
      const reason = readString(error);
      if (!session) throw new Error(reason || 'Til tanilmadi');
    } finally {
      ex.tinyasr_dealloc(code[0], code[1]);
      ex.tinyasr_dealloc(error, 512);
    }
    if (context && typeof ex.tinyasr_session_set_context === 'function') {
      const text = putCString(context);
      try {
        ex.tinyasr_session_set_context(session, 0, text[0], 0, 0);
      } finally {
        ex.tinyasr_dealloc(text[0], text[1]);
      }
    }
    flushPending();
  }

  function stopSession() {
    if (!session) return;
    try {
      ex.tinyasr_session_free(session);
    } catch {
      /* Nothing to free. */
    }
    session = 0;
  }

  function flushPending() {
    const queued = pending;
    pending = [];
    pendingSamples = 0;
    for (const samples of queued) pushAudio(samples);
  }

  function pushAudio(samples: Float32Array) {
    if (!session) {
      if (!ready) {
        // Still downloading: keep the speech instead of dropping it.
        if (pendingSamples + samples.length <= MAX_BUFFERED_SAMPLES) {
          pending.push(samples);
          pendingSamples += samples.length;
        }
      }
      return;
    }
    const pointer = withPcm(samples, (ptr) => ex.tinyasr_session_push(session, ptr, samples.length));
    post({ type: 'events', events: JSON.parse(readString(pointer) || '[]') });
  }

  async function onMessage(event: MessageEvent) {
    const message = event.data as TinyAsrRequest;
    try {
      if (message.type === 'init') {
        initPromise ??= init(message).catch((error: unknown) => {
          // A stale cached asset is the one failure worth retrying once: drop
          // the promise so the next hold downloads the files again.
          initPromise = null;
          throw Object.assign(
            error instanceof Error ? error : new Error('Model yuklanmadi'),
            { code: 'MODEL_LOAD', reported: true },
          );
        });
        await initPromise;
      } else if (message.type === 'start') {
        language = message.language;
        if (!initPromise) throw new Error('ASR worker was not initialized');
        await initPromise;
        if (ready) startSession();
      } else if (message.type === 'audio') {
        pushAudio(message.samples);
      } else if (message.type === 'stop') {
        if (session) {
          const pointer = ex.tinyasr_session_finish(session);
          post({ type: 'finished', events: JSON.parse(readString(pointer) || '[]') });
        } else {
          post({ type: 'finished', events: [] });
        }
        stopSession();
        pending = [];
        pendingSamples = 0;
      } else if (message.type === 'cancel') {
        stopSession();
        pending = [];
        pendingSamples = 0;
      } else if (message.type === 'dispose') {
        stopSession();
        if (asrModels) {
          ex.tinyasr_free(asrModels);
          asrModels = 0;
        }
        ready = false;
        initPromise = null;
      }
    } catch (error) {
      const failure = error as { reported?: boolean; code?: string };
      if (failure?.reported) return;
      post({
        type: 'error',
        code: failure?.code,
        message: error instanceof Error ? error.message : 'Ovoz modeli xatosi',
      });
    }
  }

  ctx.onmessage = onMessage;
}

export function createTinyAsrWorker(): Worker {
  const source = `(${tinyAsrWorkerMain.toString()}())`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    return new Worker(url, { type: 'module' });
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
