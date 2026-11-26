/**
 * Microphone gate for Gemini Live. Gemini bills audio input by duration, so
 * streaming silence and room noise costs as much as speech. The gate forwards
 * a short pre-roll when speech starts, keeps forwarding for a hangover after
 * the last voiced chunk, and then reports the end of the stream once so the
 * server can flush its buffer (`realtimeInput.audioStreamEnd`).
 */
export interface SpeechGateOptions {
  /** RMS level (0..1) above which a chunk counts as speech. */
  threshold?: number;
  /** Silence kept open after the last speech chunk before the gate closes. */
  holdMs?: number;
  /** Chunks kept before the first speech chunk so word onsets are not clipped. */
  preRollChunks?: number;
}

export interface SpeechGateResult {
  /** Audio chunks to send now, in order. */
  send: Uint8Array[];
  /** True once when the gate closes: send `audioStreamEnd`. */
  end: boolean;
}

export class SpeechGate {
  private open = false;
  private lastVoiceAt = 0;
  private preRoll: Uint8Array[] = [];
  private readonly threshold: number;
  private readonly holdMs: number;
  private readonly preRollChunks: number;

  constructor(options: SpeechGateOptions = {}) {
    this.threshold = options.threshold ?? 0.01;
    this.holdMs = options.holdMs ?? 1200;
    this.preRollChunks = options.preRollChunks ?? 4;
  }

  get isOpen() {
    return this.open;
  }

  /** Feed one encoded chunk with its RMS level and the current time in ms. */
  push(chunk: Uint8Array, rms: number, nowMs: number): SpeechGateResult {
    if (rms >= this.threshold) {
      this.lastVoiceAt = nowMs;
      if (this.open) return { send: [chunk], end: false };
      this.open = true;
      const send = [...this.preRoll, chunk];
      this.preRoll = [];
      return { send, end: false };
    }

    if (this.open) {
      if (nowMs - this.lastVoiceAt <= this.holdMs) return { send: [chunk], end: false };
      this.open = false;
      this.preRoll = [chunk];
      return { send: [], end: true };
    }

    this.preRoll.push(chunk);
    if (this.preRoll.length > this.preRollChunks) this.preRoll.shift();
    return { send: [], end: false };
  }

  reset() {
    this.open = false;
    this.lastVoiceAt = 0;
    this.preRoll = [];
  }
}
