/**
 * The simple surface every on-device ASR engine exposes to the app — the
 * same calls the web Worker implements. Engines emit only text over this
 * boundary; raw audio never crosses into JavaScript.
 */
export interface OnDeviceAsrEngine {
  /** Engine identifier for diagnostics ('tinyasr' | 'vosk'). */
  readonly name: string;
  /** Load model at `path` (app-specific location). Resolves when ready. */
  load(path: string): Promise<void>;
  /** Begin listening; partials arrive via callbacks. */
  start(callbacks: AsrCallbacks): Promise<void>;
  /** Stop listening and resolve with the final committed transcript. */
  stop(): Promise<string>;
  /** Discard the session without a final result (button cancel/blur). */
  cancel(): Promise<void>;
  /** Free the model (single-digit MB for TinyASR; ~49 MB model for Vosk). */
  unload(): Promise<void>;
}

export interface AsrCallbacks {
  /** Live transcript while speaking (committed + open window). */
  onPartial: (text: string) => void;
  onError?: (message: string) => void;
}

/** Uzbek Latin, on-device only — the same language constraint as web. */
export const ASR_LANGUAGE = 'uz';
export const ASR_MODEL_BASENAME = 'uz-latn.tzf';
export const VOSK_MODEL_NAME = 'model-uz-0.22';
