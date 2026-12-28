/**
 * Pure, DOM-free helpers for the on-device ASR pipeline shared by web and
 * mobile: 16 kHz mono PCM, the microphone level for the waveform UI, and the
 * swipe gestures of the voice button (hold to talk, up to lock, left to
 * cancel). Keeping this logic free of browser/RN APIs makes it unit-testable
 * and keeps both platforms on the same thresholds.
 *
 * Speech detection itself is no longer here: the web recognizer
 * (`lib/client/on-device-asr.ts`, tinyasr) carries Silero VAD and its own
 * end-of-turn head, and the native build uses the same engine.
 */
export const ASR_SAMPLE_RATE = 16_000;
/** 20 ms frames: the unit the VAD and the native bridges operate on. */
export const ASR_FRAME_SAMPLES = Math.round(ASR_SAMPLE_RATE * 0.02);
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
