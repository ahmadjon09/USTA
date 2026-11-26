import type { Equipment, OrganizationDirectory } from './types';
import { normalizeOrganizationName, OTHER_DISTRICT } from './organization-directory';
import { toCyrillic } from './i18n';

/**
 * Voice input uses the ordinary (non-Live) generateContent API. Flash-Lite is
 * a text-output model: it transcribes and understands an uploaded recording and
 * returns one structured JSON answer. There is no persistent WebSocket, no
 * server-side audio stream and no ephemeral token in this flow.
 *
 * Model page: https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite
 */
export const VOICE_MODEL = 'gemini-3.1-flash-lite';
export const VOICE_API_PATH = '/api/ai/voice';
export const VOICE_MAX_AUDIO_BYTES = 8 * 1024 * 1024;
export const VOICE_CACHE_TTL_SECONDS = 900;

export const VOICE_INTENTS = [
  'add_equipment',
  'update_status',
  'status_query',
  'need_info',
  'answer',
] as const;
export type VoiceIntent = (typeof VOICE_INTENTS)[number];

export const VOICE_STATUSES = ['repairing', 'ready', 'unrepaired', 'returned'] as const;
export type VoiceStatus = (typeof VOICE_STATUSES)[number];

/** Gemini structured output schema. All keys are always present in the reply. */
export const VOICE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    transcript: { type: 'STRING', description: 'Ovozning so‘zma-so‘z transkripti.' },
    reply: { type: 'STRING', description: 'Foydalanuvchiga aytiladigan qisqa o‘zbekcha javob.' },
    intent: { type: 'STRING', enum: [...VOICE_INTENTS] },
    fields: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING' },
        phone: { type: 'STRING' },
        serialNumber: { type: 'STRING' },
        ownerName: { type: 'STRING' },
        organizationName: { type: 'STRING' },
        district: { type: 'STRING' },
        issue: { type: 'STRING' },
        accessories: { type: 'ARRAY', items: { type: 'STRING' } },
      },
    },
    orderNumber: { type: 'STRING', description: 'Faqat raqamlar, masalan 76 yoki 000076.' },
    // Empty string means "no status change requested"; it keeps constrained
    // decoding from forcing a random status on intake/query intents.
    status: { type: 'STRING', enum: [...VOICE_STATUSES, ''] },
    repairNote: { type: 'STRING' },
    missing: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['transcript', 'reply', 'intent', 'fields', 'orderNumber', 'status', 'repairNote', 'missing'],
} as const;

export const VOICE_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/ogg',
  'audio/opus',
  'audio/mp3',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
]);

/** Canonical audio MIME without codec parameters, for the Gemini inline part. */
export function voiceAudioMime(mimeType: string) {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return VOICE_AUDIO_MIME_TYPES.has(mimeType.toLowerCase()) || VOICE_AUDIO_MIME_TYPES.has(base)
    ? base
    : '';
}

/**
 * Static prompt. Kept identical across requests of a workspace so implicit
 * caching (and the explicit cache below) can reuse the prefix. The instructions
 * are in English on purpose: the model classifies more reliably, while the
 * user-facing text stays Uzbek.
 */
export function buildVoiceInstruction(directory: OrganizationDirectory) {
  const districtLines = directory.districts.length
    ? directory.districts
        .map((item) => `- ${item.name} (also pronounced ${toCyrillic(item.name)})`)
        .join('\n')
    : '- No districts are configured yet.';

  return `You are the voice-command parser for Ustaxona, a repair-shop management app in Uzbekistan. The user holds a microphone button, speaks Uzbek, then releases it. You receive the recording. Reply with ONE JSON object that matches the supplied schema: no markdown, no commentary, no extra keys. Reason in English, but write "transcript" and "reply" in Uzbek.

HARD RULES
1. Transcribe the audio verbatim in "transcript". Keep spoken digits and names. Use correct Uzbek letters: o‘, g‘, sh, ch, and acronyms UZI, UTT, EKG, TTB.
2. Never invent a value. If a detail is unclear, leave that field empty and name it in "missing".
3. CAPITALIZATION AND SPELLING: device, person and organization names use Title Case on every word; technical acronyms stay uppercase. Notes, issue descriptions and repair notes start each sentence with a capital letter and use correct Uzbek spelling. Example: "Ekran almashtirildi. Plata kuygan."
4. "reply" is one short, polite Uzbek sentence. Never say anything was saved: the app saves only after the technician taps "Qabul qilish".
5. The application executes actions from your JSON. You never open or close screens yourself.

INTENT DECISION - APPLY IN THIS ORDER
A. If the utterance contains ANY new-device/intake detail (device name, phone, serial number, owner, fault description, accessories, organization, district), choose "add_equipment" even if required fields are missing. Fill "fields" and list absent required values in "missing". Partial dictation must still open the intake form: do NOT choose "need_info" for it.
B. Otherwise, if an order number is present together with a change verb or a new status, choose "update_status". Fill "orderNumber", "status", and "repairNote" only if a reason was spoken.
C. Otherwise, if an order number is present and the user only asks what the status is, choose "status_query". Leave "status" empty.
D. Otherwise, for a general question or help, choose "answer".
E. Choose "need_info" only when there is no actionable information at all.

ORDER NUMBER RULE
Put ONLY digits in "orderNumber", with leading zeros removed. "000076", "076", "76-chi buyurtma", "76 chi raqam", "buyurtma 76" all become "76". The server pads the number back to "000076" and resolves it in this workspace. If no number was spoken, use "".

STATUS VOCABULARY (spoken Uzbek -> enum)
- "tayyor", "ta'mirlandi", "tuzatildi", "tuzatib berildi" => "ready"
- "tuzatilmadi", "ta'mirlanmadi", "ta'mirlash imkonsiz" => "unrepaired"
- "egasiga topshirildi", "berildi", "qaytarildi" => "returned"
- "ta'mirlanmoqda", "jarayonda" => "repairing"
If an update is requested but no status is understandable, leave "status" empty and ask for it in "reply".

INTAKE FIELDS
"name" (required), "phone" (required), "serialNumber", "ownerName", "issue", "accessories" (array), "organizationName", "district".
Phone: keep only the digits the user said, for example "90 123 45 67" => "901234567". Never guess a country code.
If a district or organization matches the directory below, copy its exact spelling; otherwise write what was said and let the application decide. Never output database IDs.

DIRECTORY - use it only for spelling
${districtLines}

EXAMPLES
Audio: "Mindray UZI apparati, telefon 90 123 45 67"
=> intent "add_equipment", fields.name "Mindray UZI Apparati", fields.phone "901234567", missing [].
Audio: "000076 ning holati qanday?"
=> intent "status_query", orderNumber "76", status "".
Audio: "76 chi buyurtma tayyor, ekran almashtirildi"
=> intent "update_status", orderNumber "76", status "ready", repairNote "Ekran almashtirildi".
Audio: "76-chi tuzatilmadi, sababi plata kuygan"
=> intent "update_status", status "unrepaired", repairNote "Plata kuygan".

OUTPUT SHAPE
{"transcript":"...","reply":"...","intent":"...","fields":{"name":"","phone":"","serialNumber":"","ownerName":"","organizationName":"","district":"","issue":"","accessories":[]},"orderNumber":"","status":"","repairNote":"","missing":[]}`;
}

/**
 * The rarely changing part of the prompt: real workspace directories plus the
 * most recent orders. Cached for a short TTL; dynamic request state is appended
 * separately so the common prefix stays byte-identical.
 */
export function buildVoiceStaticContext(
  directory: OrganizationDirectory,
  equipment: Pick<Equipment, 'orderNumber' | 'name' | 'status'>[],
) {
  const districts = directory.districts.map((item) => ({ id: item.id, name: item.name }));
  const organizations = [...directory.saved, ...directory.institutions].map((item) => ({
    id: item.id,
    name: item.name,
    districtId: item.districtId ?? null,
  }));
  const orders = equipment.slice(0, 30).map((item) => ({
    orderNumber: item.orderNumber,
    name: item.name,
    status: item.status,
  }));
  return `WORKSPACE DIRECTORY\nDistricts: ${JSON.stringify(districts)}\nOrganizations: ${JSON.stringify(organizations)}\nRecent orders: ${JSON.stringify(orders)}`;
}

/** Per-utterance state: current screen and whatever the open form already has. */
export function buildVoiceDynamicContext(input: {
  screen?: string;
  draft?: Record<string, unknown> | null;
  languages?: string;
}) {
  return `CURRENT SCREEN: ${input.screen || 'general'}\nFORM STATE BEFORE THIS UTTERANCE: ${JSON.stringify(input.draft ?? {})}\nREPLY LANGUAGE: Uzbek (${input.languages || 'uz-UZ'})`;
}

export interface VoiceFieldDraft {
  name?: string;
  phone?: string;
  serialNumber?: string;
  ownerName?: string;
  organizationName?: string;
  district?: string;
  /** Directory id (or `_other`); let the form restore the select, not the model. */
  districtOptionId?: string | null;
  issue?: string;
  accessories?: string[];
}

export interface VoiceCommandResponse {
  ok: boolean;
  type: 'form' | 'status' | 'query' | 'message';
  reply: string;
  transcript: string;
  formDraft?: VoiceFieldDraft & { organizationDistrictId: string | null };
  missing?: string[];
  equipment?: { id: string; orderNumber: string; name: string; status: string };
  cached?: boolean;
  model?: string;
  error?: string;
  code?: string;
}

const ACRONYMS = new Set(['UZI', 'UTT', 'EKG', 'TTB', 'MCHJ', 'O‘Z', 'UZ']);

/** Names and places: every word starts with a capital, acronyms stay uppercase. */
export function capitalizeName(value: string) {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text
    .split(' ')
    .map((word) => {
      const upper = word.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      const lower = word.toLocaleLowerCase('uz');
      return lower.charAt(0).toLocaleUpperCase('uz') + lower.slice(1);
    })
    .join(' ');
}

/** Notes and descriptions: capital at the start of each sentence, acronyms kept. */
export function capitalizeNote(value: string) {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  let startOfSentence = true;
  return [...text].reduce((result, character) => {
    if (startOfSentence && /\p{L}/u.test(character)) {
      startOfSentence = false;
      return result + character.toLocaleUpperCase('uz');
    }
    if ('.!?'.includes(character)) startOfSentence = true;
    return result + character;
  }, '');
}

/** Backwards-compatible alias for the original exported helper. */
export const capitalizeSpoken = capitalizeName;

/**
 * Spoken order numbers are inherently fuzzy: 000076, 076, "76-chi buyurtma"
 * and "76 chi raqam" all mean order 76. Normalize to the stored 6-digit form.
 */
export function normalizeOrderNumber(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const digits = String(value).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!digits || digits.length > 9) return null;
  return digits.padStart(6, '0');
}

/** Find an order from a spoken number without trusting a model-generated ID. */
export function findOrderBySpokenNumber<
  T extends Pick<Equipment, 'id' | 'orderNumber' | 'name' | 'status'>,
>(items: T[], spoken: unknown): T | null {
  const orderNumber = normalizeOrderNumber(spoken);
  if (!orderNumber) return null;
  const exact = items.find((item) => item.orderNumber === orderNumber);
  if (exact) return exact;
  // A six-digit number is canonical; accept an unambiguous shorter match too.
  const digits = orderNumber.replace(/^0+(?=\d)/, '');
  const matches = items.filter((item) => item.orderNumber.replace(/^0+(?=\d)/, '') === digits);
  return matches.length === 1 ? matches[0] : null;
}

export function districtIdFromSpeech(
  spoken: string,
  directory: OrganizationDirectory,
): string | null {
  const needle = normalizeOrganizationName(spoken);
  if (!needle || needle.length < 3) return null;
  const match = directory.districts.find((item) => {
    const candidates = [item.name, item.name.replace(/\s+(tumani|shahri)$/i, '')].flatMap((name) => [
      normalizeOrganizationName(name),
      normalizeOrganizationName(toCyrillic(name)),
    ]);
    return candidates.some((candidate) => candidate === needle || candidate?.includes(needle));
  });
  return match?.id ?? (needle.includes('boshqa') ? OTHER_DISTRICT : null);
}
