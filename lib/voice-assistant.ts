export const VOICE_PATH = '/api/ai/voice';
export const VOICE_MAX_BYTES = 2 * 1024 * 1024;
export const VOICE_MAX_MS = 30_000;

export const VOICE_AUDIO_TYPES = {
  'audio/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/mp4': 'audio/m4a',
} as const;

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
