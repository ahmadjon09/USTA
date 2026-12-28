import { pcmLevel, resampleTo16k } from '@/lib/voice-asr';

/** The AudioWorklet module (static, same-origin, so `script-src 'self'` allows it). */
export const CAPTURE_WORKLET_URL = '/voice/capture-worklet.js?v=12';
export const CAPTURE_WORKLET_NAME = 'usta-capture';

/** Which capture engine is running: the modern one, or the deprecated fallback. */
export type CaptureEngine = 'worklet' | 'script';

export interface MicCapture {
  /** Stops the microphone and tears the graph down. Idempotent. */
  stop(): void;
  engine: CaptureEngine;
}

export interface MicCaptureHandlers {
  /** 16 kHz mono frames, ready for the recognizer. */
  onSamples(pcm: Float32Array): void;
  /** Microphone level in [0, 1], throttled to ~8/s. */
  onLevel?(level: number): void;
  onEngine?(engine: CaptureEngine): void;
}

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

/**
 * Opens the microphone and streams 16 kHz mono PCM.
 *
 * The normal graph is `MediaStreamAudioSource → AudioWorkletNode → GainNode(0)
 * → destination`. The worklet does the resampling and fixed-size chunking on
 * the audio thread; zero gain keeps the graph pulled without playing the
 * microphone through the speakers. `ScriptProcessorNode` is retained only as a
 * last-resort fallback for browsers that cannot load an AudioWorklet module.
 */
export async function startMicCapture(handlers: MicCaptureHandlers): Promise<MicCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new DOMException('Microphone is not available in this browser', 'NotSupportedError');
  }
  // tinyasr's Uzbek model was trained on raw microphone audio. In particular,
  // browser AGC can turn a quiet technician's voice into silence or pumping.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
  });

  const AudioCtor: typeof AudioContext | undefined =
    typeof window === 'undefined'
      ? undefined
      : window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
  if (!AudioCtor) {
    stream.getTracks().forEach((track) => track.stop());
    throw new DOMException('Web Audio is not supported in this browser', 'NotSupportedError');
  }

  let context!: AudioContext;
  let source!: MediaStreamAudioSourceNode;
  let contextForCleanup: AudioContext | undefined;
  try {
    context = new AudioCtor();
    contextForCleanup = context;
    if (context.state === 'suspended') await context.resume();
    source = context.createMediaStreamSource(stream);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    if (contextForCleanup) void contextForCleanup.close().catch(() => {});
    throw error;
  }
  let worklet: AudioWorkletNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let sink: GainNode | null = null;
  let lastLevelAt = 0;
  let stopped = false;

  const emit = (input: Float32Array, resampled = false) => {
    if (stopped || !input?.length) return;
    const pcm = resampled ? input : resampleTo16k(input, context.sampleRate);
    const now = performance.now();
    if (handlers.onLevel && now - lastLevelAt >= 120) {
      lastLevelAt = now;
      handlers.onLevel(pcmLevel(pcm));
    }
    handlers.onSamples(pcm);
  };

  const disconnectGraph = () => {
    try {
      worklet?.disconnect();
    } catch {
      /* Already disconnected. */
    }
    try {
      processor?.disconnect();
    } catch {
      /* Already disconnected. */
    }
    try {
      source.disconnect();
    } catch {
      /* Already disconnected. */
    }
    try {
      sink?.disconnect();
    } catch {
      /* Already disconnected. */
    }
  };

  const useScriptProcessor = (): CaptureEngine => {
    if (stopped || processor) return 'script';
    // A failed worklet may already have a connection from the source. Remove
    // it before installing the fallback so samples are not delivered twice.
    try {
      worklet?.disconnect();
      source.disconnect();
    } catch {
      /* Already disconnected. */
    }
    worklet = null;
    processor = context.createScriptProcessor(4096, 1, 1);
    sink = context.createGain();
    sink.gain.value = 0;
    processor.onaudioprocess = (event) =>
      emit(new Float32Array(event.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(sink);
    sink.connect(context.destination);
    return 'script';
  };

  const useWorklet = async (): Promise<CaptureEngine> => {
    if (!context.audioWorklet) throw new Error('AudioWorklet is not available');
    await context.audioWorklet.addModule(CAPTURE_WORKLET_URL);
    if (stopped) throw new Error('Microphone capture was stopped');
    const node = new AudioWorkletNode(context, CAPTURE_WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    worklet = node;
    node.port.onmessage = (event: MessageEvent<Float32Array>) => emit(event.data, true);
    node.onprocessorerror = () => {
      if (stopped || processor) return;
      // The processor died inside the audio thread: drop to the fallback rather
      // than recording silence. Do not report a console error for a fallback
      // that the browser explicitly supports.
      try {
        node.disconnect();
        source.disconnect();
      } catch {
        /* Already gone. */
      }
      worklet = null;
      useScriptProcessor();
      handlers.onEngine?.('script');
    };
    source.connect(node);
    sink = context.createGain();
    sink.gain.value = 0;
    node.connect(sink);
    sink.connect(context.destination);
    return 'worklet';
  };

  let engine: CaptureEngine;
  try {
    try {
      engine = await useWorklet();
    } catch {
      // Older Safari, a blocked module, or no AudioWorklet at all. The fallback
      // is intentional, but it is never the preferred path.
      engine = useScriptProcessor();
    }
    if (context.state === 'suspended') await context.resume();
    handlers.onEngine?.(engine);
  } catch (error) {
    stopped = true;
    disconnectGraph();
    stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
    throw error;
  }

  return {
    engine,
    stop() {
      if (stopped) return;
      stopped = true;
      if (worklet) worklet.port.onmessage = null;
      disconnectGraph();
      if (processor) processor.onaudioprocess = null;
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
    },
  };
}
