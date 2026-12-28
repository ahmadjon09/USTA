/**
 * Pure, DOM-free helpers for the on-device ASR pipeline shared by web and
 * mobile: 16 kHz mono PCM framing, energy VAD segmentation and the sliding
 * transcription window. Keeping this logic free of browser/RN APIs makes it
 * unit-testable and ensures both platforms cut audio the same way:
 *
 * - audio is fed in small fixed frames, never the whole recording;
 * - a segment ends at a speech pause (VAD), so segments stay short;
 * - while a segment is still open, only its trailing window is re-transcribed
 *   as a partial — the whole buffer is never re-sent to the model each tick;
 * - under backpressure the caller drops partial windows, never finals.
 */

export const ASR_SAMPLE_RATE = 16_000;
/** 20 ms frames: the unit the VAD and the native bridges operate on. */
export const ASR_FRAME_SAMPLES = Math.round(ASR_SAMPLE_RATE * 0.02);
/** Silence this long closes a segment (speech pause). */
export const ASR_SILENCE_MS = 700;
/** Trailing window re-transcribed for partials while a segment is open. */
export const ASR_PARTIAL_WINDOW_MS = 5_000;
/** How often (in speech ms) a new partial window is emitted. */
export const ASR_PARTIAL_INTERVAL_MS = 2_000;
/** Segments shorter than this are treated as clicks/noise on flush. */
export const ASR_MIN_SEGMENT_MS = 400;
/** RMS below this (float PCM in [-1, 1]) counts as silence. */
export const ASR_SILENCE_RMS = 0.012;

export function frameRms(samples: Float32Array | ArrayLike<number>): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Normalised microphone level in [0, 1] for live waveform UI. Speech RMS
 * usually sits around 0.05–0.3 while silence is near `ASR_SILENCE_RMS`, so
 * a fixed ×4 gain maps ordinary speech onto the visible range without
 * per-device calibration.
 */
export function pcmLevel(samples: Float32Array | ArrayLike<number>): number {
  return Math.min(1, frameRms(samples) * 4);
}

/** Pointer travel (px) that turns a hold into a lock / a cancel, Telegram-style. */
export const VOICE_GESTURE_LOCK_DY = -64;
export const VOICE_GESTURE_CANCEL_DX = -64;
/** A press released faster than this reads as a tap: lock instead of stop. */
export const VOICE_TAP_MAX_MS = 260;

export type VoiceGesture = 'lock' | 'cancel' | null;

/** Classifies drag travel during a hold: up locks, left cancels. */
export function classifyVoiceGesture(dx: number, dy: number): VoiceGesture {
  if (dy <= VOICE_GESTURE_LOCK_DY) return 'lock';
  if (dx <= VOICE_GESTURE_CANCEL_DX) return 'cancel';
  return null;
}

/** Linear-interpolation resample to 16 kHz mono float PCM. */
export function resampleTo16k(samples: Float32Array, inputRate: number): Float32Array {
  if (inputRate === ASR_SAMPLE_RATE) return samples;
  const ratio = ASR_SAMPLE_RATE / inputRate;
  const length = Math.max(1, Math.floor(samples.length * ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const position = i / ratio;
    const base = Math.floor(position);
    const frac = position - base;
    const a = samples[base] ?? 0;
    const b = samples[base + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export type SegmenterAction =
  | { type: 'partial'; samples: Float32Array }
  | { type: 'final'; samples: Float32Array };

interface Frame {
  samples: Float32Array;
  speech: boolean;
}

/**
 * Streaming VAD segmenter. Push 16 kHz float PCM in any chunk sizes; it
 * returns `partial` actions (trailing window of the open segment) while the
 * user speaks and a `final` action when a pause closes the segment. Call
 * `flush()` on button release to close whatever is open.
 */
export class AsrSegmenter {
  private frames: Frame[] = [];
  private segmentSamples = 0;
  private silentMs = 0;
  private sincePartialMs = 0;
  private frameBuffer: number[] = [];

  push(chunk: Float32Array): SegmenterAction[] {
    const actions: SegmenterAction[] = [];
    for (let offset = 0; offset < chunk.length; ) {
      const take = Math.min(ASR_FRAME_SAMPLES - this.frameBuffer.length, chunk.length - offset);
      for (let i = 0; i < take; i++) this.frameBuffer.push(chunk[offset + i]);
      offset += take;
      if (this.frameBuffer.length < ASR_FRAME_SAMPLES) continue;
      const frame = new Float32Array(this.frameBuffer);
      this.frameBuffer = [];
      actions.push(...this.consumeFrame(frame));
    }
    return actions;
  }

  flush(): SegmenterAction[] {
    // A trailing partial frame still counts as audio the user spoke.
    if (this.frameBuffer.length >= ASR_FRAME_SAMPLES / 2) {
      const frame = new Float32Array(this.frameBuffer);
      this.frameBuffer = [];
      const action = this.consumeFrame(frame);
      if (action.length) return [...action, ...this.closeSegment()];
    }
    this.frameBuffer = [];
    return this.closeSegment();
  }

  reset() {
    this.frames = [];
    this.segmentSamples = 0;
    this.silentMs = 0;
    this.sincePartialMs = 0;
    this.frameBuffer = [];
  }

  private consumeFrame(frame: Float32Array): SegmenterAction[] {
    const speech = frameRms(frame) >= ASR_SILENCE_RMS;
    this.frames.push({ samples: frame, speech });
    this.segmentSamples += frame.length;
    const frameMs = (frame.length / ASR_SAMPLE_RATE) * 1000;
    if (speech) {
      this.silentMs = 0;
      this.sincePartialMs += frameMs;
      if (this.sincePartialMs >= ASR_PARTIAL_INTERVAL_MS) {
        this.sincePartialMs = 0;
        return [{ type: 'partial', samples: this.trailingWindow() }];
      }
      return [];
    }
    this.silentMs += frameMs;
    if (this.segmentSamples > 0 && this.silentMs >= ASR_SILENCE_MS) {
      return this.closeSegment();
    }
    return [];
  }

  private closeSegment(): SegmenterAction[] {
    const segmentMs = (this.segmentSamples / ASR_SAMPLE_RATE) * 1000;
    const hasSpeech = this.frames.some((frame) => frame.speech);
    const samples = this.drain();
    this.silentMs = 0;
    this.sincePartialMs = 0;
    if (!hasSpeech || segmentMs < ASR_MIN_SEGMENT_MS) return [];
    return [{ type: 'final', samples }];
  }

  private trailingWindow(): Float32Array {
    const want = Math.floor((ASR_PARTIAL_WINDOW_MS / 1000) * ASR_SAMPLE_RATE);
    const parts: Float32Array[] = [];
    let total = 0;
    for (let i = this.frames.length - 1; i >= 0 && total < want; i--) {
      parts.unshift(this.frames[i].samples);
      total += this.frames[i].samples.length;
    }
    return concatFloat32(parts, total);
  }

  private drain(): Float32Array {
    const parts = this.frames.map((frame) => frame.samples);
    const total = this.segmentSamples;
    this.frames = [];
    this.segmentSamples = 0;
    return concatFloat32(parts, total);
  }
}

function concatFloat32(parts: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
