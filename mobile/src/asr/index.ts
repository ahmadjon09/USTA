import { TinyAsrEngine } from './tinyasr';

/**
 * The only engine the app ships: TinyASR (pure C99, ~7 MB RAM, offline
 * Uzbek). No model is bundled into the APK — `ensureTinyAsrModelPath`
 * downloads the weights on first voice use and caches them in app
 * documents. When the native module or the C engine is unavailable in a
 * build, loading fails and the UI falls back to manual entry; the rest of
 * the app never depends on ASR being present.
 */
export { TinyAsrEngine, ensureTinyAsrModelPath } from './tinyasr';
export type { AsrCallbacks, OnDeviceAsrEngine } from './types';
export { ASR_LANGUAGE, ASR_MODEL_BASENAME } from './types';

/** Creates the on-device ASR engine (stateless until `load` is called). */
export function createAsrEngine(): TinyAsrEngine {
  return new TinyAsrEngine();
}
