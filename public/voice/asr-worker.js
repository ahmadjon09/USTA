/**
 * tinyasr WebAssembly worker (served as a static, same-origin classic script).
 *
 * The main thread owns microphone capture; this worker owns the WASM instance,
 * model bytes, VAD and recognition sessions. Audio is transferred, never sent
 * to a network service. The worker deliberately does not start a session during
 * `init`: `start` is an explicit protocol message. This matters when the model
 * is still downloading and the first audio frames arrive at different times.
 *
 * Upstream: https://github.com/ahmadjon09/tinyasr (GPL-3.0-or-later), API 10.
 * Input is mono float 16 kHz PCM in [-1, 1]. Output is the upstream JSON event
 * stream: commit | replace | partial | eou.
 *
 * Messages in:  init | start | audio | stop | cancel | dispose
 * Messages out: progress | ready | events | finished | error
 *
 * `sessionId` is optional for backwards compatibility with older clients. New
 * clients include it so events from a cancelled/old recording cannot be applied
 * to a newer one. Assets are cache-first and have a pinned raw-GitHub fallback;
 * a Cache API failure only disables persistence, not online recognition.
 */

const SAMPLE_RATE = 16000;
/** Speech heard before the model finished downloading is kept, up to this. */
const MAX_BUFFERED_SAMPLES = SAMPLE_RATE * 120;

/** @type {any} */
let ex = null;
let wasmMemory = null;
let helperWorkers = [];
let threaded = false;
let asrModels = 0;
let session = 0;
let sessionId = 0;
let language = '';
let context = '';
/** @type {{samples: Float32Array, id: number}[]} */
let pending = [];
let pendingSamples = 0;
let initPromise = null;
let ready = false;
/** The init options, kept so a failed load can evict what it choked on. */
let initOptions = null;
let startRequested = false;
let wantedSessionId = 0;
let stopRequested = false;
let disposed = false;
const cancelledSessions = new Set();

const post = (message) => self.postMessage(message);
const memory = () => new Uint8Array((wasmMemory || ex.memory).buffer);
const messageId = (message) =>
  typeof message?.sessionId === 'number' ? message.sessionId : 0;

function readString(pointer) {
  if (!pointer || !ex) return '';
  const bytes = memory();
  if (pointer < 0 || pointer >= bytes.length) return '';
  let end = pointer;
  while (end < bytes.length && bytes[end]) end++;
  return new TextDecoder().decode(bytes.slice(pointer, end));
}

function put(bytes) {
  const pointer = ex.tinyasr_alloc(bytes.length);
  if (!pointer) throw new Error('WASM memory allocation failed');
  memory().set(bytes, pointer);
  return [pointer, bytes.length];
}

function putCString(text) {
  return put(new TextEncoder().encode(`${text}\0`));
}

function withPcm(samples, run) {
  if (!samples.length) return '[]';
  const pointer = ex.tinyasr_alloc(samples.length * 4);
  if (!pointer) throw new Error('WASM audio allocation failed');
  new Float32Array((wasmMemory || ex.memory).buffer, pointer, samples.length).set(samples);
  try {
    return run(pointer);
  } finally {
    ex.tinyasr_dealloc(pointer, samples.length * 4);
  }
}

function parseEvents(pointer) {
  const value = JSON.parse(readString(pointer) || '[]');
  if (!Array.isArray(value)) throw new Error('tinyasr returned an invalid event stream');
  return value;
}

function cacheKeys(url, fallbackUrl) {
  return fallbackUrl && fallbackUrl !== url ? [url, fallbackUrl] : [url];
}

/**
 * Cache-first download. The optional fallback URL is only a cache alias for
 * devices that downloaded an older revision; it is never fetched as a mutable
 * replacement for the pinned URL. A cached response is returned before any
 * network request, which is what makes offline recognition possible.
 */
async function asset(url, cacheName, cacheAliasUrl, onProgress) {
  let cache = null;
  const keys = cacheKeys(url, cacheAliasUrl);
  try {
    cache = await caches.open(cacheName);
    for (const key of keys) {
      const hit = await cache.match(key);
      if (!hit) continue;
      onProgress?.(1);
      // Migrate an older raw-URL entry to the current key without keeping two
      // copies of a multi-megabyte model in storage.
      if (key !== url) {
        try {
          await cache.put(url, hit.clone());
          await cache.delete(key);
        } catch {
          /* The old entry is still a valid offline fallback. */
        }
      }
      return await hit.arrayBuffer();
    }
  } catch {
    cache = null;
  }

  let lastError = null;
  // `keys` also contains legacy cache aliases. Only the immutable primary URL
  // is eligible for a new download; otherwise a pinned revision could silently
  // turn into whatever `main` contains today.
  for (const candidate of [url]) {
    try {
      const response = await fetch(candidate, { mode: 'cors', credentials: 'omit' });
      if (!response.ok) {
        lastError = new Error(`Yuklab bo‘lmadi (HTTP ${response.status}): ${candidate}`);
        continue;
      }
      const total = Number(response.headers.get('content-length') ?? 0);
      const reader = response.body?.getReader();
      let buffer;
      if (!reader) {
        buffer = new Uint8Array(await response.arrayBuffer());
        onProgress?.(1);
      } else {
        const parts = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          parts.push(value);
          received += value.byteLength;
          if (total > 0) onProgress?.(Math.min(0.99, received / total));
        }
        buffer = new Uint8Array(received);
        let offset = 0;
        for (const part of parts) {
          buffer.set(part, offset);
          offset += part.byteLength;
        }
        onProgress?.(1);
      }
      if (cache) {
        try {
          // Store under the primary key even when the response came through a
          // redirect. That gives the next offline start one canonical cache key.
          await cache.put(
            url,
            new Response(buffer.slice(), {
              status: 200,
              headers: {
                'content-type': response.headers.get('content-type') || 'application/octet-stream',
                'content-length': String(buffer.byteLength),
              },
            }),
          );
        } catch {
          /* Storage full or blocked: the session still works from memory. */
        }
      }
      return buffer.buffer;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError || new Error(`Yuklab bo‘lmadi: ${url}`);
}

/** Drops cached assets after a failed load, including fallback aliases. */
async function evictAssets(options) {
  try {
    const engine = await caches.open(options.engineCacheName);
    for (const url of cacheKeys(options.wasmUrl, options.fallbackWasmUrl)) await engine.delete(url);
    if (options.threadedWasmUrl) await engine.delete(options.threadedWasmUrl);
    for (const url of cacheKeys(options.vadUrl, options.fallbackVadUrl)) await engine.delete(url);
    const models = await caches.open(options.modelCacheName);
    for (const url of cacheKeys(options.modelUrl, options.fallbackModelUrl)) await models.delete(url);
  } catch {
    /* No Cache API, or nothing was stored. */
  }
}

/** `.gz` bytes in, plain bytes out (a file that is not gzip passes through). */
async function gunzip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const head = bytes.subarray(0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes.slice().buffer;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Bu brauzer siqilgan modelni ocholmaydi (DecompressionStream yo‘q).');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** Weighted progress avoids the UI jumping backwards between the three files. */
const ASSET_WEIGHTS = { wasm: 0.025, vad: 0.055, model: 0.92 };
function progressReporter() {
  const values = { wasm: 0, vad: 0, model: 0 };
  return (name, value) => {
    values[name] = Math.max(values[name], Math.max(0, Math.min(1, value)));
    const progress =
      values.wasm * ASSET_WEIGHTS.wasm +
      values.vad * ASSET_WEIGHTS.vad +
      values.model * ASSET_WEIGHTS.model;
    post({ type: 'progress', progress: Math.min(0.99, progress) });
  };
}

function terminateHelpers(workers = helperWorkers) {
  for (const worker of workers) {
    try {
      worker.terminate();
    } catch {
      /* Already terminated. */
    }
  }
  if (workers === helperWorkers) helperWorkers = [];
}

function canUseThreads(options) {
  return Boolean(
    options.preferThreads !== false &&
      options.threadedWasmUrl &&
      options.helperUrl &&
      self.crossOriginIsolated === true &&
      typeof SharedArrayBuffer === 'function' &&
      typeof Worker === 'function' &&
      typeof Atomics === 'object',
  );
}

/** Instantiate the upstream shared-memory build and its helper pool. */
async function instantiateThreaded(bytes, options) {
  const count = Math.min(4, Math.max(2, self.navigator?.hardwareConcurrency || 2));
  if (count < 2) throw new Error('threaded WASM needs at least two threads');
  const sharedMemory = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
  const ctl = new Int32Array(new SharedArrayBuffer(64));
  const module = await WebAssembly.compile(bytes);
  const helpers = [];
  let runTask = null;
  const parallelFor = (n, task, ctx) => {
    if (!runTask || helpers.length !== count - 1) throw new Error('thread pool is not ready');
    ctl[1] = n;
    ctl[4] = task;
    ctl[5] = ctx;
    Atomics.store(ctl, 2, 0);
    Atomics.store(ctl, 3, 0);
    Atomics.add(ctl, 0, 1);
    Atomics.notify(ctl, 0);
    for (;;) {
      const i = Atomics.add(ctl, 2, 1);
      if (i >= n) break;
      runTask(task, ctx, i);
    }
    // Every helper reports one completed step. A bounded wait avoids hanging
    // forever if a helper died; the resulting error is surfaced to the client.
    const deadline = Date.now() + 10_000;
    for (let k = 0, done; (done = Atomics.load(ctl, 3)) < helpers.length; k++) {
      if (Date.now() > deadline) throw new Error('thread helper did not finish a step');
      if (k > 2000) Atomics.wait(ctl, 3, done, 1);
    }
  };
  const instance = new WebAssembly.Instance(module, {
    env: { memory: sharedMemory, now: () => performance.now() / 1000, parallel_for: parallelFor },
  }).exports;
  runTask = instance.tinyasr_web_task;
  if (typeof runTask !== 'function') throw new Error('not a threaded tinyasr build');

  const STACK = 1 << 20;
  const allocate = instance.tinyasr_alloc;
  const tlsSize = instance.__tls_size?.value || 0;
  try {
    for (let index = 1; index < count; index++) {
      const helper = new Worker(options.helperUrl, { name: 'tinyasr-helper' });
      helpers.push(helper);
      await new Promise((resolve, reject) => {
        let settled = false;
        const timeout = setTimeout(() => finish(reject, new Error('helper startup timed out')), 10_000);
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          helper.onmessage = null;
          helper.onerror = null;
          callback(value);
        };
        helper.onmessage = (event) => {
          if (event.data === 'up') finish(resolve);
          else if (event.data?.type === 'error')
            finish(reject, new Error(event.data.message || 'helper failed'));
        };
        helper.onerror = (event) => {
          event.preventDefault?.();
          finish(reject, new Error('helper worker failed to start'));
        };
        try {
          helper.postMessage({
            mod: module,
            name: 'tinyasr',
            memory: sharedMemory,
            ctl,
            top: allocate(STACK) + STACK,
            tls: allocate(tlsSize),
            spin: 2000,
          });
        } catch (error) {
          finish(reject, error);
        }
      });
    }
  } catch (error) {
    terminateHelpers(helpers);
    throw error;
  }
  return { exports: instance, memory: sharedMemory, helpers, threaded: true };
}

async function instantiateSingle(bytes) {
  const module = await WebAssembly.compile(bytes);
  const instance = new WebAssembly.Instance(module, {
    env: { now: () => performance.now() / 1000 },
  });
  return { exports: instance.exports, memory: instance.exports.memory, helpers: [], threaded: false };
}

/** Try threads only when the platform explicitly permits them; never require them. */
async function loadEngine(options, report) {
  if (canUseThreads(options)) {
    try {
      const bytes = await asset(
        options.threadedWasmUrl,
        options.engineCacheName,
        undefined,
        (value) => report('wasm', value),
      );
      if (disposed) return null;
      return await instantiateThreaded(bytes, options);
    } catch (error) {
      terminateHelpers();
      // This is an expected fallback on a page without the required headers,
      // not a reason to make the microphone unusable.
      console.warn('[tinyasr] threaded WASM unavailable; using one thread', error);
    }
  }
  const bytes = await asset(
    options.wasmUrl,
    options.engineCacheName,
    options.fallbackWasmUrl,
    (value) => report('wasm', value),
  );
  return instantiateSingle(bytes);
}

async function beginInit(options) {
  if (initPromise) return initPromise;
  initOptions = options;
  disposed = false;
  const loading = (async () => {
    const report = progressReporter();
    const engine = await loadEngine(options, report);
    if (disposed || !engine) {
      // dispose may have arrived while the threaded module/helpers were being
      // created. The engine has not been published yet, so clean up this
      // unreferenced instance instead of leaking its helper pool.
      if (engine) terminateHelpers(engine.helpers);
      return;
    }
    ex = engine.exports;
    wasmMemory = engine.memory;
    helperWorkers = engine.helpers;
    threaded = engine.threaded;
    if (typeof ex.tinyasr_load !== 'function') throw new Error('tinyasr.wasm is not a recognizer');

    const [vadBuffer, modelBuffer] = await Promise.all([
      asset(options.vadUrl, options.engineCacheName, options.fallbackVadUrl, (value) =>
        report('vad', value),
      ).then(gunzip),
      asset(options.modelUrl, options.modelCacheName, options.fallbackModelUrl, (value) =>
        report('model', value),
      ).then(gunzip),
    ]);
    if (disposed) {
      releaseEngine();
      return;
    }
    const vad = put(new Uint8Array(vadBuffer));
    const model = put(new Uint8Array(modelBuffer));
    const error = ex.tinyasr_alloc(256);
    if (!error) throw new Error('WASM error-buffer allocation failed');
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
    if (
      threaded &&
      typeof ex.tinyasr_set_parallel_for === 'function' &&
      typeof ex.tinyasr_web_parallel_for === 'function'
    ) {
      ex.tinyasr_set_parallel_for(
        asrModels,
        ex.tinyasr_web_parallel_for(),
        0,
        helperWorkers.length + 1,
      );
    }
    language = options.language || language;
    context = options.context || '';
    ready = true;
    post({ type: 'progress', progress: 1 });
    post({
      type: 'ready',
      apiVersion: typeof ex.tinyasr_version === 'function' ? ex.tinyasr_version() : undefined,
      chunkMs: typeof ex.tinyasr_chunk_ms === 'function' ? ex.tinyasr_chunk_ms(asrModels) : undefined,
      threaded,
    });
    if (startRequested && !cancelledSessions.has(wantedSessionId)) startSession(wantedSessionId);
  })();

  // Resolve the tracked promise after reporting a failure. This prevents an
  // unhandled rejection while still allowing a later init to retry cleanly.
  const tracked = loading.catch((error) => {
    if (initPromise === tracked) initPromise = null;
    const failedSessionId = startRequested ? wantedSessionId : undefined;
    const reason = error instanceof Error ? error.message : 'Model yuklanmadi';
    if (initOptions) void evictAssets(initOptions);
    releaseEngine();
    startRequested = false;
    stopRequested = false;
    wantedSessionId = 0;
    post({
      type: 'error',
      code: 'MODEL_LOAD',
      message: reason,
      sessionId: failedSessionId,
    });
  });
  initPromise = tracked;
  return tracked;
}

function discardSession() {
  if (session) {
    try {
      ex.tinyasr_session_free(session);
    } catch {
      /* The WASM instance may already have been disposed. */
    }
  }
  session = 0;
  sessionId = 0;
}

/** Release the engine and every helper owned by the current init attempt. */
function releaseEngine() {
  discardSession();
  if (asrModels && ex) {
    try {
      ex.tinyasr_free(asrModels);
    } catch {
      /* Already disposed. */
    }
  }
  asrModels = 0;
  terminateHelpers();
  threaded = false;
  wasmMemory = null;
  ex = null;
  ready = false;
  sessionId = 0;
}

function clearPending(id) {
  if (id === undefined) {
    pending = [];
    pendingSamples = 0;
    return;
  }
  pending = pending.filter((item) => item.id !== id);
  pendingSamples = pending.reduce((total, item) => total + item.samples.length, 0);
}

function startSession(id) {
  if (!ready || !asrModels || disposed || cancelledSessions.has(id)) return;
  if (session && sessionId === id) return;
  discardSession();
  const code = putCString(language);
  const error = ex.tinyasr_alloc(512);
  if (!error) throw new Error('WASM session error-buffer allocation failed');
  memory()[error] = 0;
  try {
    session = ex.tinyasr_session_new(asrModels, code[0], ex.tinyasr_clock(), 1, 0, error, 512);
    const reason = readString(error);
    if (!session) throw new Error(reason || 'Til tanilmadi');
    sessionId = id;
  } finally {
    ex.tinyasr_dealloc(code[0], code[1]);
    ex.tinyasr_dealloc(error, 512);
  }
  if (context && typeof ex.tinyasr_session_set_context === 'function') {
    const text = putCString(context);
    try {
      // API 10: (session, title, description, caption, score). Vocabulary is a
      // title, not a description; score 0 selects the upstream default.
      ex.tinyasr_session_set_context(session, text[0], 0, 0, 0);
    } finally {
      ex.tinyasr_dealloc(text[0], text[1]);
    }
  }
  flushPending(id);
  if (stopRequested && wantedSessionId === id) finishSession(id);
}

function requestStart(message) {
  const id = messageId(message);
  if (disposed || cancelledSessions.has(id)) return;
  startRequested = true;
  wantedSessionId = id;
  stopRequested = false;
  cancelledSessions.delete(id);
  language = message.language || language;
  // Audio queued for an older recording is stale; keep only frames belonging
  // to this explicit start request (normally none have arrived yet).
  pending = pending.filter((item) => item.id === id);
  pendingSamples = pending.reduce((total, item) => total + item.samples.length, 0);
  if (session && sessionId !== id) discardSession();
  if (ready) {
    startSession(id);
  } else if (initPromise) {
    void initPromise.then(() => {
      if (ready && startRequested && wantedSessionId === id && !cancelledSessions.has(id)) {
        try {
          startSession(id);
        } catch (error) {
          reportError(error, id);
        }
      }
    });
  } else {
    post({ type: 'error', code: 'NOT_INITIALIZED', message: 'ASR worker was not initialized', sessionId: id });
  }
}

function queueAudio(samples, id) {
  if (disposed || cancelledSessions.has(id)) return;
  if (session && sessionId === id) {
    pushAudio(samples, id);
    return;
  }
  if (!startRequested || wantedSessionId !== id) {
    // A legacy client that forgot `start` must not silently record silence.
    if (ready && ++droppedWithoutSession % 50 === 1)
      console.warn('[tinyasr] audio dropped: no session (missing start?)');
    return;
  }
  pending.push({ samples, id });
  pendingSamples += samples.length;
  // The normal recording limit is 30 s, well below this 120 s ceiling. If a
  // client ignores that limit, drop the oldest buffered audio instead of allowing
  // an unbounded queue during a slow download.
  while (pendingSamples > MAX_BUFFERED_SAMPLES && pending.length > 1) {
    const removed = pending.shift();
    pendingSamples -= removed.samples.length;
  }
  if (pendingSamples > MAX_BUFFERED_SAMPLES && pending.length === 1) {
    const only = pending[0];
    only.samples = only.samples.slice(-MAX_BUFFERED_SAMPLES);
    pendingSamples = only.samples.length;
  }
}

let droppedWithoutSession = 0;

function pushAudio(samples, id) {
  if (!session || sessionId !== id || disposed) return;
  if (!samples.length) {
    post({ type: 'events', events: [], sessionId: id });
    return;
  }
  const pointer = withPcm(samples, (ptr) => ex.tinyasr_session_push(session, ptr, samples.length));
  post({ type: 'events', events: parseEvents(pointer), sessionId: id });
}

function flushPending(id) {
  if (!pending.length) return;
  const queued = [];
  const remaining = [];
  for (const item of pending) (item.id === id ? queued : remaining).push(item);
  pending = remaining;
  pendingSamples = remaining.reduce((total, item) => total + item.samples.length, 0);
  for (const item of queued) pushAudio(item.samples, id);
}

function finishSession(id) {
  if (!session || sessionId !== id) {
    post({ type: 'finished', events: [], sessionId: id });
    return;
  }
  flushPending(id);
  const pointer = ex.tinyasr_session_finish(session);
  const events = parseEvents(pointer);
  post({ type: 'finished', events, sessionId: id });
  discardSession();
  clearPending(id);
  if (wantedSessionId === id) {
    startRequested = false;
    stopRequested = false;
    wantedSessionId = 0;
  }
}

function requestStop(message) {
  const id = messageId(message);
  if (disposed || cancelledSessions.has(id)) return;
  stopRequested = true;
  wantedSessionId = id;
  if (session && sessionId === id) {
    finishSession(id);
    return;
  }
  if (ready && startRequested) {
    startSession(id);
    if (session && sessionId === id) finishSession(id);
    return;
  }
  if (initPromise && startRequested) {
    void initPromise.then(() => {
      if (ready && stopRequested && wantedSessionId === id && !cancelledSessions.has(id)) {
        try {
          startSession(id);
          if (session && sessionId === id) finishSession(id);
        } catch (error) {
          reportError(error, id);
        }
      }
    });
    return;
  }
  // Stop without a session is still a useful acknowledgement to the client.
  post({ type: 'finished', events: [], sessionId: id });
  stopRequested = false;
}

function requestCancel(message) {
  const id = messageId(message);
  cancelledSessions.add(id);
  if (wantedSessionId === id) {
    startRequested = false;
    stopRequested = false;
    wantedSessionId = 0;
  }
  if (sessionId === id) discardSession();
  clearPending(id);
}

function requestDispose() {
  disposed = true;
  startRequested = false;
  stopRequested = false;
  wantedSessionId = 0;
  clearPending();
  releaseEngine();
  initPromise = null;
  cancelledSessions.clear();
}

function reportError(error, id) {
  const reason = error instanceof Error ? error.message : 'Ovoz modeli xatosi';
  post({ type: 'error', code: error?.code, message: reason, sessionId: id });
}

self.onmessage = (event) => {
  const message = event.data;
  const id = messageId(message);
  try {
    if (message.type === 'init') {
      // Return the loading promise for test harnesses and embedders; browsers
      // ignore the return value and still receive messages normally.
      return beginInit(message).catch((error) => reportError(error, id));
    } else if (message.type === 'start') {
      requestStart(message);
    } else if (message.type === 'audio') {
      const samples =
        message.samples instanceof Float32Array
          ? message.samples
          : new Float32Array(message.samples || []);
      queueAudio(samples, id);
    } else if (message.type === 'stop') {
      requestStop(message);
    } else if (message.type === 'cancel') {
      requestCancel(message);
    } else if (message.type === 'dispose') {
      requestDispose();
    }
  } catch (error) {
    reportError(error, id);
  }
};
