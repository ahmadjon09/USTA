import { TinyAsrEngine } from './tinyasr';
import { VoskEngine } from './vosk';
import type { OnDeviceAsrEngine } from './types';

export type { AsrCallbacks, OnDeviceAsrEngine } from './types';
export { ASR_LANGUAGE, ASR_MODEL_BASENAME, VOSK_MODEL_NAME } from './types';

export interface AsrSelection {
  engine: OnDeviceAsrEngine;
  /** Model path/name the engine must load (app-bundled location). */
  modelPath: string;
}

/**
 * Engine preference for low-end devices: TinyASR first (single-digit MB RAM,
 * ~7× real-time on a Snapdragon 665), Vosk only as a working fallback.
 * `tinyAsrModelPath` is empty until CI places the uz-latn weights
 * (`scripts/fetch-asr-assets.sh`); without them the selection falls back.
 */
export function selectAsrEngine(tinyAsrModelPath = ''): AsrSelection {
  const tinyasr = new TinyAsrEngine();
  if (tinyAsrModelPath && tinyasr.isAvailable()) {
    return { engine: tinyasr, modelPath: tinyAsrModelPath };
  }
  return { engine: new VoskEngine(), modelPath: 'model-uz-0.22' };
}
