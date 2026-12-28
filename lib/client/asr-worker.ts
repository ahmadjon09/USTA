/**
 * On-device Uzbek ASR worker bootstrap.
 *
 * The worker body is a plain function serialized with `toString()` and
 * loaded from a Blob URL. That keeps the runtime-critical path free of TS
 * syntax and bundler worker quirks (Turbopack serves `new URL(...worker.ts)`
 * as a raw asset, which browsers cannot execute), while still letting
 * TypeScript check the surrounding code. Inside the function, no TS-only
 * syntax may be used — it is shipped verbatim to the browser.
 *
 * Everything the worker loads comes from this app's own origin:
 * - `/asr/<version>/transformers.web.min.js` — the runtime (`npm run asr:prepare`)
 * - `/asr/<version>/ort-wasm-*.wasm` — ONNX Runtime (same directory)
 * - `/api/ai/model/<repo>/...` — the Uzbek Whisper files, proxied by our server
 *   and cached in the browser Cache API, so later sessions are fully offline.
 * `allowRemoteModels = false` makes a stray request to huggingface.co
 * impossible even if a future change forgets one of the settings above.
 *
 * Audio samples arrive as transferred Float32Array buffers and never leave
 * the device; only recognised text is posted back to the main thread.
 */
function asrWorkerMain() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = self as any;
  let transcriber: any = null;
  let initPromise: Promise<void> | null = null;

  const post = (message: any) => ctx.postMessage(message);

  async function init(options: any) {
    const mod = await import(/* webpackIgnore: true */ /* @vite-ignore */ options.runtimeUrl);
    const env = mod.env;
    // Local-only model loading: Transformers.js resolves every file against
    // `localModelPath` (our proxy) and never falls back to the Hub.
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = options.modelPath;
    env.useBrowserCache = true;
    if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
      // Self-hosted ONNX Runtime wasm (same origin) instead of the jsDelivr
      // default, which the Content-Security-Policy blocks.
      env.backends.onnx.wasm.wasmPaths = options.wasmPath;
      // No COOP/COEP headers on the app → no SharedArrayBuffer → single thread.
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.proxy = false;
    }
    transcriber = await mod.pipeline('automatic-speech-recognition', options.model, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (event: any) => {
        if (event && event.status === 'progress' && typeof event.progress === 'number') {
          post({ type: 'progress', progress: Math.min(1, Math.max(0, event.progress / 100)) });
        }
      },
    });
  }

  async function transcribe(samples: Float32Array) {
    if (!transcriber) throw new Error('ASR model is not loaded');
    const attempts = [
      { language: 'uzbek', task: 'transcribe', return_timestamps: false },
      { language: 'uz', task: 'transcribe', return_timestamps: false },
      { task: 'transcribe', return_timestamps: false },
    ];
    let lastError: unknown = null;
    for (const options of attempts) {
      try {
        const output = await transcriber(samples, options);
        return typeof output === 'string' ? output : (output && output.text) || '';
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('ASR failed');
  }

  ctx.onmessage = async (event: MessageEvent) => {
    const message = event.data;
    try {
      if (message.type === 'init') {
        initPromise ??= init(message).then(() => {
          post({ type: 'ready' });
        });
        await initPromise;
      } else if (message.type === 'transcribe') {
        if (!initPromise) throw new Error('ASR worker was not initialized');
        await initPromise;
        const text = await transcribe(message.samples);
        post({ type: 'result', id: message.id, text: String(text).trim() });
      } else if (message.type === 'dispose') {
        transcriber = null;
        initPromise = null;
        post({ type: 'ready' });
      }
    } catch (error) {
      post({
        type: 'error',
        id: message.type === 'transcribe' ? message.id : undefined,
        message: error instanceof Error ? error.message : 'On-device ASR failed',
      });
    }
  };
}

export function createAsrWorker(): Worker {
  const source = `(${asrWorkerMain.toString()}())`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    return new Worker(url, { type: 'module' });
  } finally {
    // The URL stays valid for the worker's lifetime in practice, but revoke
    // after construction tick so long sessions do not leak blob URLs. Some
    // browsers require the URL to remain alive while loading; revoke on a
    // macrotask after the worker had a chance to fetch it.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
