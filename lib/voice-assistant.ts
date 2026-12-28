import { ASR_MODEL_REPO } from './asr-model';

export const VOICE_PATH = '/api/ai/voice';
/**
 * The district already chosen in the form, if any. It lets a bare "22 o.p."
 * resolve against that district's directory without the speaker repeating it.
 */
export const VOICE_DISTRICT_HEADER = 'x-ustaxona-district';
export const VOICE_MAX_MS = 30_000;

/**
 * @deprecated Audio is no longer uploaded: transcription runs on the device
 * and only transcript text is sent to `/api/ai/fill`. These constants remain
 * for older clients/tests that still reference the retired audio format list.
 */
export const VOICE_MAX_BYTES = 2 * 1024 * 1024;
export const VOICE_AUDIO_TYPES = {
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/m4a',
} as const;

/**
 * On-device Uzbek Whisper (ONNX, int8) run in a Web Worker via Transformers.js.
 * Both the model files and the runtime are served by this app itself — see
 * `lib/asr-model.ts` — so no request ever leaves for huggingface.co or a CDN.
 */
export const VOICE_ASR_MODEL_ID = ASR_MODEL_REPO;

export type VoiceField =
  | 'name'
  | 'serialNumber'
  | 'ownerName'
  | 'phone'
  | 'organizationName'
  | 'issue'
  | 'accessories';

export type VoiceToolEvent =
  | { field: VoiceField; value: string | string[] }
  | { field: 'tuman'; optionId: string; resetOrganization: boolean };

export type VoiceResult = { events: VoiceToolEvent[]; needsReview: boolean };
