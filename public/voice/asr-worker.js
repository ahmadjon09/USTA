/**
 * tinyasr WebAssembly worker (served as a static file, not bundled).
 *
 * This is the only place that touches the wasm module, so the main thread keeps
 * painting the form while inference runs. It is a plain ES module on purpose:
 * the bundler never transforms it, so what ships is exactly what runs on every
 * device (a bundled copy serialized with `Function.prototype.toString()` is at
 * the mercy of whatever the compiler emits).
 *
 * Upstream: https://github.com/ahmadjon09/tinyasr (GPL-3.0-or-later). The
 * engine is a quantized INT4 streaming recognizer with Silero VAD and an
 * end-of-turn head built in: audio goes in as 16 kHz mono float chunks, JSON
 * events come out while the user is still speaking.
 *
 * Messages in:  init | start | audio | stop | cancel | dispose
 * Messages out: progress | ready | events | finished | error | level
 *
 * Assets are fetched once and kept in the Cache API, so a session after the
 * first download is fully offline.
 */

const SAMPLE_RATE = 16000;
/** Speech heard before the model finished downloading is kept, up to this. */
const MAX_BUFFERED_SAMPLES = SAMPLE_RATE * 120;

/** @type {any} */
let ex = null;
let asrModels = 0;
let session = 0;
let language = '';
let context = '';
/** Audio that arrived while the model was still loading. */
let pending = [];
let pendingSamples = 0;
let initPromise = null;
let ready = false;
/** The init options, kept so a failed load can evict what it choked on. */
let initOptions = null;

const post = (message) => self.postMessage(message);
const memory = () => new Uint8Array(ex.memory.buffer);

function readString(pointer) {
  if (!pointer) return '';
  const bytes = memory();
  let end = pointer;
  while (bytes[end]) end++;
  return new TextDecoder().decode(bytes.slice(pointer, end));
}

function put(bytes) {
  const pointer = ex.tinyasr_alloc(bytes.length);
  memory().set(bytes, pointer);
  return [pointer, bytes.length];
}

function putCString(text) {
  return put(new TextEncoder().encode(`${text}\0`));
}

function withPcm(samples, run) {
  const pointer = ex.tinyasr_alloc(samples.length * 4);
  new Float32Array(ex.memory.buffer, pointer, samples.length).set(samples);
  try {
    return run(pointer);
  } finally {
    ex.tinyasr_dealloc(pointer, samples.length * 4);
  }
}

/** Cache-first download: the model is fetched once per device, not per session. */
async function asset(url, cacheName) {
  let cache = null;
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
  const parts = [];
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

/**
 * Drops the cached assets after a failed load. Without this, one aborted or
 * truncated download (a closed tab, a dropped Wi-Fi) poisons the cache: every
 * later attempt reads the same broken bytes and fails identically, which looks
 * exactly like "the model never works".
 */
async function evictAssets(options) {
  try {
    const engine = await caches.open(options.engineCacheName);
    await engine.delete(options.wasmUrl);
    await engine.delete(options.vadUrl);
    const models = await caches.open(options.modelCacheName);
    await models.delete(options.modelUrl);
  } catch {
    /* No Cache API, or nothing was stored. */
  }
}

/** `.gz` bytes in, plain bytes out (a file that is not gzip passes through). */
async function gunzip(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Bu brauzer siqilgan modelni ocholmaydi (DecompressionStream yo‘q).');
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function init(options) {
  initOptions = options;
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

let droppedWithoutSession = 0;

function pushAudio(samples) {
  if (!session) {
    if (!ready) {
      // Still downloading: keep the speech instead of dropping it.
      if (pendingSamples + samples.length <= MAX_BUFFERED_SAMPLES) {
        pending.push(samples);
        pendingSamples += samples.length;
      }
    } else if (++droppedWithoutSession % 50 === 1) {
      // Ready but no session: a client that forgot `start`. Never silent.
      console.warn('[tinyasr] audio dropped: no session (missing start?)');
    }
    return;
  }
  const pointer = withPcm(samples, (ptr) => ex.tinyasr_session_push(session, ptr, samples.length));
  post({ type: 'events', events: JSON.parse(readString(pointer) || '[]') });
}

async function onMessage(event) {
  const message = event.data;
  try {
    if (message.type === 'init') {
      initPromise ??= init(message).catch((error) => {
        // A stale cached asset is the one failure worth retrying once: drop the
        // promise so the next hold downloads the files again. The message goes
        // out here, not in the outer catch: a silent failure looks exactly like
        // "the microphone does nothing", which is the hardest bug to report.
        initPromise = null;
        const reason = error instanceof Error ? error.message : 'Model yuklanmadi';
        console.error('[tinyasr] init failed:', error);
        if (initOptions) void evictAssets(initOptions);
        post({ type: 'error', code: 'MODEL_LOAD', message: reason });
        throw Object.assign(new Error(reason), { reported: true });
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
    if (error?.reported) return;
    post({
      type: 'error',
      code: error?.code,
      message: error instanceof Error ? error.message : 'Ovoz modeli xatosi',
    });
  }
}

self.onmessage = onMessage;
