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

/** On-device Uzbek Whisper (ONNX, int8) run in a Web Worker via Transformers.js. */
export const VOICE_ASR_MODEL_ID = 'davron112/whisper-tiny-uz-onnx';
/** Transformers.js runtime loaded inside the ASR worker (kept out of the main bundle). */
export const VOICE_ASR_RUNTIME_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2';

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
