import {
  createTinyAsrWorker,
  type TinyAsrReply,
} from './tinyasr-worker';
import {
  TINYASR_ENGINE_CACHE_NAME,
  TINYASR_MODEL_URL,
  TINYASR_VAD_URL,
  TINYASR_WASM_URL,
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
import { pcmLevel, resampleTo16k } from '@/lib/voice-asr';
import { VOICE_MAX_MS } from '@/lib/voice-assistant';

export type AsrStatus = 'loading-model' | 'ready' | 'recording' | 'error';

export interface OnDeviceAsrCallbacks {
  /** Live transcript while the user speaks: committed text + the open sentence. */
  onPartial: (text: string) => void;
  /**
   * Only the words the model will not change any more. Forms fill from this,
   * so a half-recognized word never lands in the form and then flips back.
   */
  onStable?: (text: string) => void;
  /** The speaker paused long enough that the model considers the sentence over. */
  onEndOfTurn?: (text: string) => void;
  /** Microphone level in [0, 1], throttled to ~8/s, for waveform UI. */
  onLevel?: (level: number) => void;
  onStatus?: (status: AsrStatus, detail?: number) => void;
  onError?: (message: string) => void;
}

/**
 * Browser on-device ASR: microphone → 16 kHz mono PCM → tinyasr (WebAssembly,
 * in a Worker) → live Uzbek text, word by word, while the technician speaks.
 *
 * The engine (`ahmadjon09/tinyasr`) streams instead of transcribing windows:
 * Silero VAD and an end-of-turn head run inside the model, so partial words
 * appear every ~300 ms and every finished word is committed once. That is what
 * makes the ~3–6 s wait of the old window-by-window Whisper pipeline go away.
 *
 * Audio never leaves the device; only the recognised text is handed to the
 * caller. The ~35 MB recognizer (model, VAD, wasm) is downloaded once,
 * stored in the Cache API (`lib/client/tinyasr-store.ts`) and reused offline;
 * speech that happens during the first download is buffered, not lost.
 *
 * The recognition language follows the script picked in Settings
 * (lotin/kirill/aralash → `uz-Latn` / `uz-Cyrl` / `uz-Latin-Russian`).
 */
export class OnDeviceAsr {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private modelReady = false;
  private transcript: TinyAsrTranscript = EMPTY_TRANSCRIPT;
  private lastLive = '';
  private lastStable = '';

  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private source: AudioNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private lastLevelAt = 0;
  private startedAt = 0;
  private timer: number | undefined;
  private running = false;
  /** Resolver of the pending `finished` reply (see `stop()`). */
  private finishWaiter: ((events: TinyAsrEvent[]) => void) | null = null;

  constructor(private callbacks: OnDeviceAsrCallbacks) {}

  get isRunning() {
    return this.running;
  }

  /** Idempotent: creates the worker and loads the model once per session. */
  ensureModel(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.callbacks.onStatus?.('loading-model', 0);
    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = createTinyAsrWorker();
      } catch (error) {
        this.readyPromise = null;
        reject(error instanceof Error ? error : new Error('ASR worker unavailable'));
        return;
      }
      this.worker = worker;
      const onMessage = (event: MessageEvent<TinyAsrReply>) => {
        const message = event.data;
        if (message.type === 'progress') {
          this.callbacks.onStatus?.('loading-model', message.progress);
        } else if (message.type === 'ready') {
          this.modelReady = true;
          this.callbacks.onStatus?.('ready');
          resolve();
        } else if (message.type === 'error' && !this.modelReady) {
          this.readyPromise = null;
          reject(new Error(message.message));
        }
      };
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', () => {
        this.readyPromise = null;
        reject(new Error('ASR worker failed to start'));
      });
      worker.postMessage({
        type: 'init',
        wasmUrl: TINYASR_WASM_URL,
        vadUrl: TINYASR_VAD_URL,
        modelUrl: TINYASR_MODEL_URL,
        language: this.language(),
        context: voiceBiasVocabulary(),
        modelCacheName: TINYASR_CACHE_NAME,
        engineCacheName: TINYASR_ENGINE_CACHE_NAME,
      });
      this.attachWorker(worker);
    });
    return this.readyPromise;
  }

  private language(): string {
    try {
      return tinyasrLanguage(readTinyAsrScript());
    } catch {
      return tinyasrLanguage('latn');
    }
  }

  private attachWorker(worker: Worker) {
    worker.addEventListener('message', (event: MessageEvent<TinyAsrReply>) => {
      const message = event.data;
      if (message.type === 'events') {
        this.applyEvents(message.events as TinyAsrEvent[]);
      } else if (message.type === 'finished') {
        const waiter = this.finishWaiter;
        this.finishWaiter = null;
        this.applyEvents(message.events as TinyAsrEvent[]);
        waiter?.(message.events as TinyAsrEvent[]);
      } else if (message.type === 'error') {
        this.callbacks.onError?.(message.message);
      }
    });
  }

  private applyEvents(events: TinyAsrEvent[]) {
    if (!events.length) return;
    const previousEou = this.transcript.eou;
    this.transcript = applyTinyAsrEvents(this.transcript, events);
    const live = transcriptText(this.transcript);
    if (live && live !== this.lastLive) {
      this.lastLive = live;
      this.callbacks.onPartial(live);
    }
    const stable = stableText(this.transcript);
    if (stable && stable !== this.lastStable) {
      this.lastStable = stable;
      this.callbacks.onStable?.(stable);
    }
    if (
      this.transcript.eou !== null &&
      this.transcript.eou !== previousEou &&
      this.transcript.eou > 0.5 &&
      stable
    ) {
      this.callbacks.onEndOfTurn?.(stable);
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      throw new DOMException(
        'Microphone capture is not supported in this browser',
        'NotSupportedError',
      );
    }
    // Downloading starts on intent (hover/focus); if it is still running the
    // worker keeps the audio and recognises it as soon as the model is there.
    void this.ensureModel().catch((error) => {
      this.callbacks.onError?.(error instanceof Error ? error.message : 'ASR unavailable');
    });
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    const AudioCtor: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    // Capture at the device rate and resample ourselves: a 16 kHz
    // AudioContext gives silence on some Android/Chrome combinations.
    this.audioCtx = new AudioCtor();
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (event) => {
      if (!this.running) return;
      const inputRate = this.audioCtx?.sampleRate ?? 16_000;
      const pcm = resampleTo16k(new Float32Array(event.inputBuffer.getChannelData(0)), inputRate);
      const now = performance.now();
      if (now - this.lastLevelAt >= 120) {
        this.lastLevelAt = now;
        this.callbacks.onLevel?.(pcmLevel(pcm));
      }
      // The buffer is ours alone (resampleTo16k allocates), so transfer it.
      this.worker?.postMessage({ type: 'audio', samples: pcm }, [pcm.buffer]);
      if (now - this.startedAt > VOICE_MAX_MS) {
        void this.stop().catch(() => {});
        this.callbacks.onError?.('too-long');
      }
    };
    this.source.connect(this.processor);
    this.processor.connect(this.audioCtx.destination);
    this.transcript = EMPTY_TRANSCRIPT;
    this.lastLive = '';
    this.lastStable = '';
    this.startedAt = performance.now();
    this.running = true;
    this.callbacks.onStatus?.('recording');
  }

  /**
   * Stops capture, flushes the open words and returns the final transcript.
   * If the very first download is still running, it waits for it (bounded)
   * instead of throwing away the speech the model has buffered.
   */
  async stop(): Promise<string> {
    if (!this.running) return this.lastStable;
    this.running = false;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    this.teardownCapture();
    if (!this.modelReady && this.readyPromise) {
      await Promise.race([
        this.readyPromise.catch(() => {}),
        new Promise((resolve) => window.setTimeout(resolve, 15_000)),
      ]);
    }
    const finished = new Promise<void>((resolve) => {
      const settle = () => resolve();
      this.finishWaiter = () => settle();
      this.timer = window.setTimeout(settle, 8_000);
    });
    this.worker?.postMessage({ type: 'stop' });
    await finished;
    window.clearTimeout(this.timer);
    this.finishWaiter = null;
    this.callbacks.onStatus?.('ready');
    return this.lastStable.trim();
  }

  /** Aborts without sending anything anywhere; partials are discarded. */
  cancel() {
    this.running = false;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    this.teardownCapture();
    this.worker?.postMessage({ type: 'cancel' });
    this.transcript = EMPTY_TRANSCRIPT;
    this.lastLive = '';
    this.lastStable = '';
    this.finishWaiter = null;
  }

  dispose() {
    this.cancel();
    this.worker?.postMessage({ type: 'dispose' });
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.modelReady = false;
  }

  private teardownCapture() {
    try {
      this.processor?.disconnect();
      this.source?.disconnect();
    } catch {
      /* Already disconnected. */
    }
    this.processor = null;
    this.source = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.audioCtx?.close().catch(() => {});
    this.audioCtx = null;
  }
}
