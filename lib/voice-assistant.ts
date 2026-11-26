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
 * caching (and the explicit cache below) can reuse the prefix.
 */
export function buildVoiceInstruction(directory: OrganizationDirectory) {
  const districts = directory.districts.map((district) => district.name);
  const districtLines = districts.length
    ? districts.map((name) => `- ${name} (aytilishi: ${toCyrillic(name)})`).join('\n')
    : '- Hozircha tumanlar katalogi mavjud emas.';

  return `Siz Ustaxona servis markazi ilovasining ovozli yordamchisisiz. Foydalanuvchi mikrofon tugmasini bosib turib gapiradi; siz yozuvni tushunib, FAQAT JSON ko‘rinishida javob berasiz. Hech qanday izoh yoki markdown yozmang.

UMUMIY QOIDALAR
- Ovozdagi uzbekcha gaplarni aniq transkripsiya qiling. "UZI, UTT, EKG, TTB" kabi qisqartmalar va "o‘, g‘, sh, ch" harflarini to‘g‘ri yozing.
- Hech qachon qiymat o‘ylab chiqarmang yoki eshitilmagan narsani kiritmang. Aniq bo‘lmaganda missing ga so‘raladigan maydonni yozing.
- Shaxs nomlari, muassasa va qurilma nomlari har bir so‘zining bosh harfi katta bo‘lsin. Izoh va tavsiflar to‘g‘ri imlo bilan, jumla boshlari bosh harf bilan yozilsin. TeXnika qisqartmalari katta harfda qolsin: UZI, UTT, EKG, TTB.
- reply maydoni 1-2 qisqa jumladan iborat, xushmuomala o‘zbek tilida bo‘lsin. "Saqladim" demang: saqlashni server va foydalanuvchi bajaradi.

Intent tanlovi:
- add_equipment: foydalanuvchi yangi apparat/qurilma qabul qilmoqchi va uning ma’lumotlarini aytyapti. fields ni to‘ldiring.
- update_status: foydalanuvchi aniq buyurtma raqamini aytib, uning holatini O‘ZGARTIRISHNI so‘rayapti (masalan: "076 raqamni tayyor qilib qoy", "76-chi buyurtma tuzatilmadi, sababi plata kuygan"). status va kerak bo‘lsa repairNote ni to‘ldiring.
- status_query: foydalanuvchi faqat holatni so‘rayapti, o‘zgartirish so‘ramayapti. Hech narsa o‘zgartirmang.
- need_info: harakat uchun yetarli ma’lumot yo‘q. missing ga nima so‘rash kerakligini yozing.
- answer: oddiy savol yoki{yordam}; reply bilan javob bering.

BUYURTMA RAQAMI
- orderNumber maydoniga FAQAT raqamlarni yozing. "000076", "076", "76-chi buyurtma", "76 chi raqam" -> "76". "Buyurtma raqami 000076" -> "76". Raqam 6 xonali bo‘lib server tomonidan 000076 ko‘rinishiga keltiriladi.
- Raqam aytilmagan bo‘lsa orderNumber = "". Raqamni taxmin qilmang.

HOLATLAR
- "tayyor, tamirlandi, ta’mirlandi, tuzatildi, tuzatib berildi" -> ready.
- "tuzatilmadi, tamirlanmadi, ta’mirlab bo‘lmadi" -> unrepaired.
- "egasiga topshirildi, berildi, qaytarildi" -> returned.
- "ta’mirlanmoqda, tamirlanmoqda, jarayonda" -> repairing.
- Holat o‘zgartirilganda izoh aytilsa, repairNote ga to‘g‘ri imlo va bosh harf bilan yozing (masalan: "Ekran almashtirildi"). Izoh aytilmagan bo‘lsa repairNote = "".

YANGI QURILMA MAYDONLARI
- name: apparat nomi (majburiy), phone: telefon raqami (majburiy, aytilgandek raqamlar), serialNumber, ownerName, issue (nosozlik tavsifi), accessories (ro‘yxat), organizationName, district.
- Bir nechta maydon bir gapda aytilsa, ularning hammasini ajrating. Qurilma nomi bilan nosozlik tavsifini aralashtirmang.
- Telefon noaniq bo‘lsa uni kiritmang va missing ga qo‘shing.
- Tuman nomi katalogda bo‘lsa district maydoniga aynan shu nomni yozing. Katalogdagi muassasa nomi aytilsa organizationName ga katalogdagi ko‘rinishda yozing. Taxminiy ID yozmang.
${districtLines}

JAVOB SHABLONI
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
  const orders = equipment.slice(0, 60).map((item) => ({
    orderNumber: item.orderNumber,
    name: item.name,
    status: item.status,
  }));
  return `ISH MAYDONI KATALOGI\nTumanlar: ${JSON.stringify(districts)}\nMuassasalar: ${JSON.stringify(organizations)}\nSo‘nggi buyurtmalar: ${JSON.stringify(orders)}`;
}

/** Per-utterance state: current screen and whatever the open form already has. */
export function buildVoiceDynamicContext(input: {
  screen?: string;
  draft?: Record<string, unknown> | null;
  languages?: string;
}) {
  return `HOZIRGI EKRAN: ${input.screen || 'umumiy'}\nFORMADAGI MA’LUMOTLAR: ${JSON.stringify(input.draft ?? {})}\nTIL: ${input.languages || 'uz-UZ'}`;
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
