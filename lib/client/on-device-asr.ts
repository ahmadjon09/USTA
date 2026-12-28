import { createAsrWorker } from './asr-worker';
import { AsrSegmenter, pcmLevel, resampleTo16k, type SegmenterAction } from '@/lib/voice-asr';
import { ASR_MODEL_PATH, ASR_RUNTIME_DIR, ASR_RUNTIME_URL } from '@/lib/asr-model';
import { VOICE_ASR_MODEL_ID, VOICE_MAX_MS } from '@/lib/voice-assistant';
import { mergeTranscript } from '@/lib/voice-fill';

export type AsrStatus = 'loading-model' | 'ready' | 'recording' | 'error';

export interface OnDeviceAsrCallbacks {
  /** Live transcript while holding the button: committed text + open window. */
  onPartial: (text: string) => void;
  /** Microphone level in [0, 1], throttled to ~8/s, for waveform UI. */
  onLevel?: (level: number) => void;
  onStatus?: (status: AsrStatus, detail?: number) => void;
  onError?: (message: string) => void;
}

interface PendingResult {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  final: boolean;
}

type WorkerReply =
  | { type: 'ready' }
  | { type: 'progress'; progress: number }
  | { type: 'result'; id: number; text: string }
  | { type: 'error'; id?: number; message: string };

/**
 * Browser on-device ASR: microphone → 16 kHz mono PCM (Web Audio) → VAD
 * segmentation → Uzbek Whisper in a Worker → partial/final Uzbek Latin text.
 * No audio leaves the device; only transcript text is handed to the caller.
 *
 * The ~60 MB model is streamed from our own origin (`/api/ai/model/...`,
 * first hold) and kept in the browser Cache API, so later holds work fully
 * offline. Inference runs off the main thread; partial windows are dropped
 * under backpressure rather than queued.
 */
export class OnDeviceAsr {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingResult>();
  private queue: Promise<void> = Promise.resolve();
  private droppedPartials = 0;

  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private source: AudioNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private segmenter = new AsrSegmenter();
  private committed = '';
  private currentPartial = '';
  private lastLevelAt = 0;
  private startedAt = 0;
  private timer: number | undefined;
  private running = false;

  constructor(private callbacks: OnDeviceAsrCallbacks) {}

  get isRunning() {
    return this.running;
  }

  /** Idempotent: creates the worker and loads the model once per session. */
  ensureModel(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.callbacks.onStatus?.('loading-model', 0);
    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        this.worker = createAsrWorker();
      } catch (error) {
        this.readyPromise = null;
        reject(error instanceof Error ? error : new Error('ASR worker unavailable'));
        return;
      }
      const onMessage = (event: MessageEvent<WorkerReply>) => {
        const message = event.data;
        if (message.type === 'progress') {
          this.callbacks.onStatus?.('loading-model', message.progress);
        } else if (message.type === 'ready') {
          this.worker?.removeEventListener('message', onMessage);
          this.attachWorker();
          this.callbacks.onStatus?.('ready');
          resolve();
        } else if (message.type === 'error') {
          this.worker?.removeEventListener('message', onMessage);
          this.readyPromise = null;
          reject(new Error(message.message));
        }
      };
      this.worker.addEventListener('message', onMessage);
      this.worker.addEventListener('error', () => {
        this.worker?.removeEventListener('message', onMessage);
        this.readyPromise = null;
        reject(new Error('ASR worker failed to start'));
      });
      // All three are this app's own origin (see `lib/asr-model.ts`). They are
      // made absolute here because the worker runs from a `blob:` URL, so a
      // relative path would depend on the blob base resolving to our origin.
      const origin = window.location.origin;
      this.worker.postMessage({
        type: 'init',
        model: VOICE_ASR_MODEL_ID,
        runtimeUrl: origin + ASR_RUNTIME_URL,
        wasmPath: origin + ASR_RUNTIME_DIR,
        modelPath: origin + ASR_MODEL_PATH,
      });
    });
    return this.readyPromise;
  }

  private attachWorker() {
    this.worker?.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
      const message = event.data;
      if (message.type === 'result') {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        pending.resolve(message.text);
      } else if (message.type === 'error' && message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        pending.reject(new Error(message.message));
      }
    });
  }

  async start(): Promise<void> {
    if (this.running) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === 'undefined') {
      throw new DOMException(
        'Microphone capture is not supported in this browser',
        'NotSupportedError',
      );
    }
    // Start capturing immediately and load the model in the background: the
    // worker queues transcription requests until initialization finishes, so
    // speech during the first (~60 MB) download is not lost.
    void this.ensureModel().catch((error) => {
      this.callbacks.onError?.(error instanceof Error ? error.message : 'ASR unavailable');
    });
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    const AudioCtor: typeof AudioContext =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtor({ sampleRate: 16_000 });
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    this.source = this.audioCtx.createMediaStreamSource(this.stream);
    // ScriptProcessor is deprecated but universally available and adequate for
    // 20–250 ms buffers; an AudioWorklet would need a separately served module.
    this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (event) => {
      if (!this.running) return;
      const inputRate = this.audioCtx?.sampleRate ?? 16_000;
      const downmixed = event.inputBuffer.getChannelData(0);
      const pcm = resampleTo16k(new Float32Array(downmixed), inputRate);
      // Waveform level, throttled: onaudioprocess fires every ~256 ms at
      // 4096 samples/16 kHz, and the UI only needs a lively few updates/s.
      const now = performance.now();
      if (now - this.lastLevelAt >= 120) {
        this.lastLevelAt = now;
        this.callbacks.onLevel?.(pcmLevel(pcm));
      }
      const actions = this.segmenter.push(pcm);
      for (const action of actions) this.handleAction(action);
      if (performance.now() - this.startedAt > VOICE_MAX_MS) {
        void this.stop().catch(() => {});
        this.callbacks.onError?.('too-long');
      }
    };
    this.source.connect(this.processor);
    this.processor.connect(this.audioCtx.destination);
    this.segmenter.reset();
    this.committed = '';
    this.currentPartial = '';
    this.droppedPartials = 0;
    this.startedAt = performance.now();
    this.running = true;
    this.callbacks.onStatus?.('recording');
  }

  /** Stops capture, flushes the open segment and returns the final transcript. */
  async stop(): Promise<string> {
    if (!this.running) return this.committed;
    this.running = false;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    const actions = this.segmenter.flush();
    this.teardownCapture();
    for (const action of actions) this.handleAction(action);
    await this.queue;
    this.callbacks.onStatus?.('ready');
    return this.committed.trim();
  }

  /** Aborts without sending anything anywhere; partials are discarded. */
  cancel() {
    this.running = false;
    this.callbacks.onLevel?.(0);
    window.clearTimeout(this.timer);
    this.teardownCapture();
    this.segmenter.reset();
    this.committed = '';
    this.currentPartial = '';
  }

  dispose() {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
    this.pending.clear();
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

  private handleAction(action: SegmenterAction) {
    // Serialize inference: one window at a time keeps weak CPUs responsive.
    // Partials arriving while the worker is busy are dropped (the next window
    // supersedes them); finals are never dropped.
    if (action.type === 'partial' && this.pending.size > 0) {
      this.droppedPartials++;
      return;
    }
    const samples = action.samples;
    const final = action.type === 'final';
    this.queue = this.queue.then(async () => {
      try {
        const text = await this.transcribe(samples);
        if (final) {
          this.currentPartial = '';
          this.committed = mergeTranscript(this.committed, text);
        } else {
          this.currentPartial = text;
        }
        this.emitPartial();
      } catch (error) {
        this.callbacks.onError?.(error instanceof Error ? error.message : 'ASR failed');
      }
    });
  }

  private emitPartial() {
    const text = this.currentPartial
      ? mergeTranscript(this.committed, this.currentPartial)
      : this.committed;
    if (text) this.callbacks.onPartial(text);
  }

  private transcribe(samples: Float32Array): Promise<string> {
    if (!this.worker) return Promise.reject(new Error('ASR worker is not available'));
    const id = this.nextId++;
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, final: false });
      // Transfer a copy so the segmenter's buffers stay reusable.
      const copy = new Float32Array(samples);
      this.worker?.postMessage({ type: 'transcribe', id, samples: copy }, [copy.buffer]);
    });
  }
}
