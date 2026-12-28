import {
  createTinyAsrWorker,
  type TinyAsrReply,
} from './tinyasr-worker';
import {
  TINYASR_ENGINE_CACHE_NAME,
  TINYASR_MODEL_URL,
  TINYASR_VAD_URL,
  TINYASR_WASM_URL,
  TINYASR_THREADED_WASM_URL,
  TINYASR_HELPER_URL,
  TINYASR_LEGACY_WASM_URL,
  TINYASR_LEGACY_VAD_URL,
  TINYASR_LEGACY_MODEL_URL,
  readTinyAsrScript,
  tinyasrLanguage,
  TINYASR_CACHE_NAME,
} from './tinyasr-store';
import {
  EMPTY_TRANSCRIPT,
  applyTinyAsrEvents,
  stableText,
  transcriptText,
  type TinyAsrEvent,
  type TinyAsrTranscript,
} from './tinyasr-transcript';
import { voiceBiasVocabulary } from '@/lib/accessories';
import { VOICE_MAX_MS } from '@/lib/voice-assistant';
import { startMicCapture, type CaptureEngine, type MicCapture } from '@/lib/client/voice-capture';

export type AsrStatus = 'loading-model' | 'ready' | 'recording' | 'error';

export interface OnDeviceAsrCallbacks {
  /** Live transcript while the user speaks: committed text + the open sentence. */
  onPartial: (text: string) => void;
  /** Only words the model has finalized; suitable for form filling. */
  onStable?: (text: string) => void;
  /** The speaker paused long enough that the model considers the sentence over. */
  onEndOfTurn?: (text: string) => void;
  /** Microphone level in [0, 1], throttled to ~8/s, for waveform UI. */
  onLevel?: (level: number) => void;
  onEngine?: (engine: CaptureEngine) => void;
  onStatus?: (status: AsrStatus, detail?: number) => void;
  onError?: (message: string) => void;
}

interface FinishWaiter {
  id: number;
  resolve: () => void;
}

/**
 * Browser on-device ASR: microphone → AudioWorklet resampling → 16 kHz mono
 * PCM → tinyasr WebAssembly in a Worker → live Uzbek text.
 *
 * The worker protocol is intentionally session-based. `init` only loads the
 * model; `start` creates a session. Audio can arrive while the model is still
 * downloading: the worker bounds and queues it until that explicit session
 * exists. Every recording has a generation id, so a cancelled recording cannot
 * paint events into the next one.
 *
 * Audio never leaves the device; only recognised text is handed to the caller.
 * The recognizer assets are cache-first and remain usable offline after their
 * first successful download.
 */
export class OnDeviceAsr {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private resolveModel: (() => void) | null = null;
  private rejectModel: ((error: Error) => void) | null = null;
  private modelReady = false;
  private transcript: TinyAsrTranscript = EMPTY_TRANSCRIPT;
  private lastLive = '';
  private lastStable = '';
  private lastError = '';

  private capture: MicCapture | null = null;
  private startedAt = 0;
  private timer: number | undefined;
  private running = false;
  private starting = false;
  private stopping = false;
  /** Incremented for every new recording and every cancellation. */
  private generation = 0;
  private startPromise: Promise<void> | null = null;
  private stopPromise: Promise<string> | null = null;
  private rejectStart: ((error: Error) => void) | null = null;
  private finishWaiter: FinishWaiter | null = null;

  constructor(private callbacks: OnDeviceAsrCallbacks) {}

  get isRunning() {
    return this.running;
  }

  /** Idempotent: creates the worker and loads the model once per session. */
  ensureModel(): Promise<void> {
    if (this.modelReady && this.worker) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;

    this.callbacks.onStatus?.('loading-model', 0);
    let worker: Worker;
    try {
      worker = createTinyAsrWorker();
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error('ASR worker unavailable');
      this.notifyError(error.message);
      return Promise.reject(error);
    }
    this.worker = worker;

    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.readyPromise = promise;
    this.resolveModel = resolve;
    this.rejectModel = reject;

    worker.addEventListener('message', (event: MessageEvent<TinyAsrReply>) => {
      this.handleWorkerMessage(worker, event.data);
    });
    worker.addEventListener('error', (event) => {
      event.preventDefault?.();
      this.handleWorkerError(worker, new Error('ASR worker failed to start'));
    });
    worker.addEventListener('messageerror', () => {
      this.handleWorkerError(worker, new Error('ASR worker returned an unreadable message'));
    });

    try {
      worker.postMessage({
        type: 'init',
        wasmUrl: TINYASR_WASM_URL,
        threadedWasmUrl: TINYASR_THREADED_WASM_URL,
        helperUrl: TINYASR_HELPER_URL,
        preferThreads: true,
        vadUrl: TINYASR_VAD_URL,
        modelUrl: TINYASR_MODEL_URL,
        fallbackWasmUrl: TINYASR_LEGACY_WASM_URL,
        fallbackVadUrl: TINYASR_LEGACY_VAD_URL,
        fallbackModelUrl: TINYASR_LEGACY_MODEL_URL,
        language: this.language(),
        context: voiceBiasVocabulary(),
        modelCacheName: TINYASR_CACHE_NAME,
        engineCacheName: TINYASR_ENGINE_CACHE_NAME,
      });
    } catch (cause) {
      this.handleWorkerError(
        worker,
        cause instanceof Error ? cause : new Error('Could not initialize ASR worker'),
      );
    }
    return promise;
  }

  private language(): string {
    try {
      return tinyasrLanguage(readTinyAsrScript());
    } catch {
      return tinyasrLanguage('latn');
    }
  }

  private notifyError(message: string) {
    // Worker errors and the surrounding start() catch can observe the same
    // failure in the same tick. Do not show the same alert twice.
    if (this.lastError === message) return;
    this.lastError = message;
    this.callbacks.onError?.(message);
  }

  private handleWorkerMessage(worker: Worker, message: TinyAsrReply) {
    if (this.worker !== worker) return;
    if (message.type === 'progress') {
      this.callbacks.onStatus?.('loading-model', message.progress);
      return;
    }
    if (message.type === 'ready') {
      this.modelReady = true;
      this.lastError = '';
      this.callbacks.onStatus?.('ready');
      const resolve = this.resolveModel;
      this.resolveModel = null;
      this.rejectModel = null;
      resolve?.();
      return;
    }
    if (
      (message.type === 'events' || message.type === 'finished' || message.type === 'error') &&
      message.sessionId !== undefined &&
      message.sessionId !== this.generation
    ) {
      return;
    }
    if (message.type === 'events') {
      this.applyEvents(message.events as TinyAsrEvent[]);
    } else if (message.type === 'finished') {
      this.applyEvents(message.events as TinyAsrEvent[]);
      const waiter = this.finishWaiter;
      if (waiter && (message.sessionId === undefined || message.sessionId === waiter.id)) {
        this.finishWaiter = null;
        waiter.resolve();
      }
    } else if (message.type === 'error') {
      this.handleWorkerError(worker, new Error(message.message), message.sessionId);
    }
  }

  private handleWorkerError(worker: Worker, error: Error, sessionId?: number) {
    if (this.worker !== worker) return;
    if (sessionId !== undefined && sessionId !== this.generation) return;
    this.notifyError(error.message || 'ASR unavailable');
    this.callbacks.onStatus?.('error');

    const wasLoading = !this.modelReady && !!this.readyPromise;
    this.modelReady = false;
    this.readyPromise = null;
    if (wasLoading) {
      const reject = this.rejectModel;
      this.resolveModel = null;
      this.rejectModel = null;
      reject?.(error);
    }
    this.running = false;
    this.starting = false;
    this.teardownCapture();
    const waiter = this.finishWaiter;
    this.finishWaiter = null;
    waiter?.resolve();
    // A failed WASM/session is not safe to reuse. The next hold creates a fresh
    // worker and can still use the cache-first assets.
    worker.terminate();
    if (this.worker === worker) this.worker = null;
    const rejectStart = this.rejectStart;
    this.rejectStart = null;
    rejectStart?.(error);
  }

  private applyEvents(events: TinyAsrEvent[]) {
    if (!events.length) return;
    const wasRunning = this.running;
    const previousEou = this.transcript.eou;
    this.transcript = applyTinyAsrEvents(this.transcript, events);
    const live = transcriptText(this.transcript);
    if (live !== this.lastLive) {
      this.lastLive = live;
      if (wasRunning) this.callbacks.onPartial(live);
    }
    const stable = stableText(this.transcript);
    if (stable !== this.lastStable) {
      this.lastStable = stable;
      // While stop() is draining the final events, update the returned text but
      // do not schedule another partial Gemini request behind the final one.
      if (wasRunning) this.callbacks.onStable?.(stable);
    }
    if (
      wasRunning &&
      this.transcript.eou !== null &&
      this.transcript.eou !== previousEou &&
      this.transcript.eou > 0.5 &&
      stable
    ) {
      this.callbacks.onEndOfTurn?.(stable);
    }
  }

  start(): Promise<void> {
    // Only reuse a promise owned by the currently active/starting recording.
    // A stale promise may still be waiting for getUserMedia after stop/cancel;
    // returning it here would make the next hold wait forever.
    if (this.startPromise && (this.running || this.starting)) return this.startPromise;
    if (this.running || this.starting) return Promise.resolve();

    // Invalidate any stale start/stop operation before taking a new generation.
    // Its own continuation checks the generation and cannot tear down this one.
    if (this.startPromise || this.stopping) {
      const previousId = this.generation;
      this.worker?.postMessage({ type: 'cancel', sessionId: previousId });
      window.clearTimeout(this.timer);
      this.timer = undefined;
      const waiter = this.finishWaiter;
      this.finishWaiter = null;
      waiter?.resolve();
    }
    this.startPromise = null;
    this.stopPromise = null;
    const audioCtor =
      typeof window !== 'undefined'
        ? window.AudioContext ??
          (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (!navigator.mediaDevices?.getUserMedia || (!audioCtor && typeof AudioContext === 'undefined')) {
      return Promise.reject(
        new DOMException('Microphone capture is not supported in this browser', 'NotSupportedError'),
      );
    }

    const id = ++this.generation;
    this.running = true;
    this.starting = true;
    this.stopping = false;
    // Set this before capture starts, not after the first audio callback. A
    // long-lived page must never mistake page uptime for recording duration.
    this.startedAt = performance.now();
    this.transcript = EMPTY_TRANSCRIPT;
    this.lastLive = '';
    this.lastStable = '';
    this.lastError = '';
    this.callbacks.onLevel?.(0);

    let modelPromise: Promise<void>;
    try {
      modelPromise = this.ensureModel();
    } catch (cause) {
      this.running = false;
      this.starting = false;
      return Promise.reject(cause instanceof Error ? cause : new Error('ASR unavailable'));
    }
    // Post start immediately, before awaiting either promise. The worker queues
    // audio that arrives during the download behind this explicit request.
    this.worker?.postMessage({ type: 'start', language: this.language(), sessionId: id });

    const capturePromise = startMicCapture({
      onSamples: (pcm) => {
        if (this.generation !== id || !this.running) return;
        this.worker?.postMessage({ type: 'audio', samples: pcm, sessionId: id }, [pcm.buffer]);
        if (performance.now() - this.startedAt > VOICE_MAX_MS) {
          this.notifyError('too-long');
          void this.stop().catch(() => {});
        }
      },
      onLevel: (level) => {
        if (this.generation === id && this.running) this.callbacks.onLevel?.(level);
      },
      onEngine: (engine) => {
        if (this.generation === id) this.callbacks.onEngine?.(engine);
      },
    });
    // Own the capture as soon as it resolves, not only when the model race
    // wins. If stop/cancel wins first, or a new hold has started, stop this
    // exact capture immediately; its generation guard prevents it from
    // touching the newer recording.
    void capturePromise
      .then((capture) => {
        if (this.generation !== id || !this.running || this.stopping) {
          capture.stop();
          return;
        }
        this.capture = capture;
      })
      .catch(() => {});

    let startFailed = false;
    const failStart = (cause: unknown, notify = true): Error => {
      if (startFailed) return cause instanceof Error ? cause : new Error('ASR unavailable');
      startFailed = true;
      const error = cause instanceof Error ? cause : new Error('ASR unavailable');
      // A user stop/cancel wins over a late model error. Otherwise stop the
      // microphone immediately and surface the actual loading/capture reason.
      if (this.generation === id && !this.stopping && this.running) {
        this.running = false;
        this.starting = false;
        this.teardownCapture();
        this.worker?.postMessage({ type: 'cancel', sessionId: id });
        this.callbacks.onStatus?.('error');
        if (notify) this.notifyError(error.message);
      }
      // The ownership handler above stops a capture that resolves after this
      // failure; if it already resolved, teardownCapture() stopped it above.
      return error;
    };
    // Waiting for model *success* here would make the first hold unusable until
    // a ~35 MB download finishes. Race capture against model failure instead;
    // audio is already queued by the worker while that download continues.
    const modelFailure = modelPromise.then(
      () => new Promise<never>(() => {}),
      (cause) => Promise.reject(failStart(cause)),
    );
    let rejectWorker!: (error: Error) => void;
    const workerFailure = new Promise<never>((_, reject) => {
      rejectWorker = reject;
    });
    this.rejectStart = rejectWorker;

    const promise = (async () => {
      try {
        const capture = await Promise.race([capturePromise, modelFailure, workerFailure]);
        if (this.generation !== id || !this.running) {
          // The ownership handler above has already stopped a stale capture;
          // stop() also tears down this.capture if it won the race meanwhile.
          return;
        }
        this.capture = capture;
        this.starting = false;
        this.callbacks.onStatus?.('recording');
      } catch (cause) {
        // Capture errors are returned to the UI so it can show the specific
        // permission/device reason. Model failures have already been reported
        // by the rejection branch above.
        const error = failStart(cause, false);
        if (this.generation !== id || this.stopping) return;
        throw error;
      } finally {
        if (this.rejectStart === rejectWorker) this.rejectStart = null;
      }
    })();
    this.startPromise = promise;
    const clear = () => {
      if (this.startPromise === promise) this.startPromise = null;
    };
    promise.then(clear, clear);
    return promise;
  }

  /** Stops capture, drains the final events and returns the stable transcript. */
  stop(): Promise<string> {
    if (this.stopping && this.stopPromise) return this.stopPromise;
    if (!this.running && !this.starting) return Promise.resolve(this.lastStable.trim());

    const id = this.generation;
    // The start operation may still be waiting for getUserMedia. Detach its
    // promise so a subsequent hold can start; its generation guard will stop
    // the late capture when it arrives.
    this.startPromise = null;
    this.rejectStart = null;
    this.running = false;
    this.starting = false;
    this.stopping = true;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    this.teardownCapture();

    const promise = (async () => {
      let timedOut = false;
      const finished = new Promise<void>((resolve) => {
        this.finishWaiter = { id, resolve };
        if (!this.worker) {
          resolve();
          return;
        }
        this.timer = window.setTimeout(() => {
          timedOut = true;
          resolve();
        }, 15_000);
      });
      this.worker?.postMessage({ type: 'stop', sessionId: id });
      await finished;
      // cancel(), a timeout, or a newer hold may have superseded this stop.
      // Do not clear the newer operation's timer/waiter or return its text.
      if (this.generation !== id) return '';
      window.clearTimeout(this.timer);
      this.timer = undefined;
      this.finishWaiter = null;
      if (timedOut && this.generation === id) {
        // Do not let a late finished reply mutate a newer recording. The stable
        // text collected so far is still returned to the caller.
        this.generation++;
        this.worker?.postMessage({ type: 'cancel', sessionId: id });
      }
      this.stopping = false;
      if (this.generation === id || !timedOut) {
        this.callbacks.onStatus?.(this.modelReady ? 'ready' : 'error');
      }
      return this.lastStable.trim();
    })();
    this.stopPromise = promise;
    const clear = () => {
      if (this.stopPromise === promise) this.stopPromise = null;
    };
    promise.then(clear, clear);
    return promise;
  }

  /** Aborts without sending anything anywhere; partials are discarded. */
  cancel() {
    const id = this.generation;
    this.generation++;
    this.startPromise = null;
    this.stopPromise = null;
    this.rejectStart = null;
    this.running = false;
    this.starting = false;
    this.stopping = false;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.teardownCapture();
    this.worker?.postMessage({ type: 'cancel', sessionId: id });
    const waiter = this.finishWaiter;
    this.finishWaiter = null;
    waiter?.resolve();
    this.transcript = EMPTY_TRANSCRIPT;
    this.lastLive = '';
    this.lastStable = '';
    this.lastError = '';
  }

  dispose() {
    this.cancel();
    const worker = this.worker;
    worker?.postMessage({ type: 'dispose' });
    worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.modelReady = false;
    const reject = this.rejectModel;
    this.resolveModel = null;
    this.rejectModel = null;
    reject?.(new DOMException('ASR worker disposed', 'AbortError'));
  }

  private teardownCapture() {
    this.capture?.stop();
    this.capture = null;
  }
}
