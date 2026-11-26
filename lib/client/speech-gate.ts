/**
 * Short-window microphone gate. It waits for sustained voice before opening,
 * sends a bounded pre-roll so syllable onsets survive, then closes after a
 * short silence tail. The Live hook resets it and disables the media track
 * whenever the agent is thinking or speaking.
 */
export interface SpeechGateOptions {
  /** RMS level (0..1) above which a chunk counts as speech. */
  threshold?: number;
  /** Silence kept open after the last voiced chunk before the stream ends. */
  holdMs?: number;
  /** Quiet chunks retained before a candidate utterance. */
  preRollChunks?: number;
  /** Above-threshold audio duration required before any mic data is sent. */
  minSpeechMs?: number;
}

export interface SpeechGateResult {
  /** Audio chunks to send now, in order. */
  send: Uint8Array[];
  /** True once when the gate closes: send `audioStreamEnd`. */
  end: boolean;
  /** True only on the transition from closed to open. */
  started: boolean;
}

export class SpeechGate {
  private open = false;
  private lastVoiceAt = 0;
  private candidateActive = false;
  private candidateSpeechMs = 0;
  private lastPushAt: number | null = null;
  private preRoll: Uint8Array[] = [];
  private candidate: Uint8Array[] = [];
  private readonly threshold: number;
  private readonly holdMs: number;
  private readonly preRollChunks: number;
  private readonly minSpeechMs: number;

  constructor(options: SpeechGateOptions = {}) {
    this.threshold = options.threshold ?? 0.015;
    this.holdMs = options.holdMs ?? 700;
    this.preRollChunks = options.preRollChunks ?? 8;
    this.minSpeechMs = options.minSpeechMs ?? 300;
  }

  get isOpen() {
    return this.open;
  }

  /** Feed one PCM chunk with RMS and its capture time/duration in milliseconds. */
  push(chunk: Uint8Array, rms: number, nowMs: number, durationMs = 0): SpeechGateResult {
    const elapsed =
      durationMs > 0
        ? durationMs
        : this.lastPushAt === null
          ? 0
          : Math.max(0, nowMs - this.lastPushAt);
    this.lastPushAt = nowMs;

    if (this.open) {
      if (rms >= this.threshold) {
        this.lastVoiceAt = nowMs;
        return { send: [chunk], end: false, started: false };
      }
      if (nowMs - this.lastVoiceAt <= this.holdMs)
        return { send: [chunk], end: false, started: false };
      this.open = false;
      this.candidateActive = false;
      this.candidateSpeechMs = 0;
      this.candidate = [];
      this.preRoll = [chunk];
      return { send: [], end: true, started: false };
    }

    if (rms >= this.threshold) {
      if (!this.candidateActive) {
        this.candidateActive = true;
        this.candidateSpeechMs = 0;
        this.candidate = [...this.preRoll, chunk];
        this.preRoll = [];
      } else {
        this.candidate.push(chunk);
      }
      this.lastVoiceAt = nowMs;
      this.candidateSpeechMs += elapsed;
      if (this.candidate.length > 64) this.candidate.splice(0, this.candidate.length - 64);
      if (this.candidateSpeechMs >= this.minSpeechMs) {
        this.open = true;
        const send = this.candidate;
        this.candidate = [];
        this.candidateActive = false;
        this.candidateSpeechMs = 0;
        return { send, end: false, started: true };
      }
      return { send: [], end: false, started: false };
    }

    if (this.candidateActive) {
      if (nowMs - this.lastVoiceAt <= this.holdMs) {
        this.candidate.push(chunk);
        return { send: [], end: false, started: false };
      }
      this.candidate = [];
      this.candidateActive = false;
      this.candidateSpeechMs = 0;
    }

    this.preRoll.push(chunk);
    if (this.preRoll.length > this.preRollChunks) this.preRoll.shift();
    return { send: [], end: false, started: false };
  }

  reset() {
    this.open = false;
    this.lastVoiceAt = 0;
    this.candidateActive = false;
    this.candidateSpeechMs = 0;
    this.lastPushAt = null;
    this.preRoll = [];
    this.candidate = [];
  }
}
