import { pcmLevel, resampleTo16k } from '@/lib/voice-asr';

/** The AudioWorklet module (static, same-origin, so `script-src 'self'` allows it). */
export const CAPTURE_WORKLET_URL = '/voice/capture-worklet.js?v=11';
export const CAPTURE_WORKLET_NAME = 'usta-capture';

/** Which capture engine is running: the modern one, or the deprecated fallback. */
export type CaptureEngine = 'worklet' | 'script';

export interface MicCapture {
  /** Stops the microphone and tears the graph down. Idempotent. */
  stop(): void;
  engine: CaptureEngine;
}

export interface MicCaptureHandlers {
  /** 16 kHz mono frames, resampled and ready for the recognizer. */
  onSamples(pcm: Float32Array): void;
  /** Microphone level in [0, 1], throttled to ~8/s. */
  onLevel?(level: number): void;
  onEngine?(engine: CaptureEngine): void;
}

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

/**
 * Opens the microphone and streams 16 kHz mono PCM.
 *
 * The audio graph is: `MediaStreamAudioSource → AudioWorkletNode → GainNode(0)
 * → destination`. The zero gain keeps the graph pulled (a worklet with no
 * destination is never scheduled) without playing the microphone through the
 * speakers. Browsers without `AudioWorklet` fall back to `ScriptProcessorNode`
 * — deprecated, but it still works, and silence would be worse.
 */
export async function startMicCapture(handlers: MicCaptureHandlers): Promise<MicCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new DOMException('Microphone is not available in this browser', 'NotSupportedError');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  });
  const AudioCtor: typeof AudioContext =
    window.AudioContext ?? (window as AudioWindow).webkitAudioContext!;
  const context = new AudioCtor();
  if (context.state === 'suspended') await context.resume();
  const source = context.createMediaStreamSource(stream);

  let worklet: AudioWorkletNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let sink: GainNode | null = null;
  let lastLevelAt = 0;
  let stopped = false;

  const emit = (input: Float32Array) => {
    if (stopped || !input?.length) return;
    const pcm = resampleTo16k(input, context.sampleRate);
    const now = performance.now();
    if (handlers.onLevel && now - lastLevelAt >= 120) {
      lastLevelAt = now;
      handlers.onLevel(pcmLevel(pcm));
    }
    handlers.onSamples(pcm);
  };

  const useScriptProcessor = (): CaptureEngine => {
    processor = context.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) =>
      emit(new Float32Array(event.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(context.destination);
    return 'script';
  };

  const useWorklet = async (): Promise<CaptureEngine> => {
    if (!context.audioWorklet) throw new Error('AudioWorklet is not available');
    await context.audioWorklet.addModule(CAPTURE_WORKLET_URL);
    const node = new AudioWorkletNode(context, CAPTURE_WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    node.port.onmessage = (event: MessageEvent<Float32Array>) => emit(event.data);
    node.onprocessorerror = () => {
      // The processor died inside the audio thread: drop to the fallback rather
      // than recording silence.
      try {
        node.disconnect();
      } catch {
        /* Already gone. */
      }
      worklet = null;
      if (stopped || processor) return;
      useScriptProcessor();
      handlers.onEngine?.('script');
    };
    source.connect(node);
    sink = context.createGain();
    sink.gain.value = 0;
    node.connect(sink);
    sink.connect(context.destination);
    worklet = node;
    return 'worklet';
  };

  let engine: CaptureEngine;
  try {
    engine = await useWorklet();
  } catch {
    // Older Safari, a blocked module, or no AudioWorklet at all.
    engine = useScriptProcessor();
  }
  handlers.onEngine?.(engine);

  return {
    engine,
    stop() {
      if (stopped) return;
      stopped = true;
      try {
        if (worklet) worklet.port.onmessage = null;
        worklet?.disconnect();
        processor?.disconnect();
        source.disconnect();
        sink?.disconnect();
      } catch {
        /* Already disconnected. */
      }
      if (processor) processor.onaudioprocess = null;
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
    },
  };
}
