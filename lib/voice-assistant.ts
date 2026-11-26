import type { EquipmentInput, EquipmentStatus } from './types';
import { normalizeSearch } from './search-normalize';

export const ORDER_NO_MIN_WIDTH = 6;
/** SQLite INTEGER is a signed 64-bit value; keep comparisons string-safe. */
export const MAX_ORDER_NO = 9_223_372_036_854_775_807n;

const spokenDigits: Record<string, string> = {
  nol: '0',
  bir: '1',
  ikki: '2',
  uch: '3',
  tort: '4',
  besh: '5',
  olti: '6',
  yetti: '7',
  sakkiz: '8',
  toqqiz: '9',
};
const spokenValues: Record<string, bigint> = {
  ...Object.fromEntries(Object.entries(spokenDigits).map(([word, digit]) => [word, BigInt(digit)])),
  on: 10n,
  yigirma: 20n,
  ottiz: 30n,
  qirq: 40n,
  ellik: 50n,
  oltmish: 60n,
  yetmish: 70n,
  sakson: 80n,
  toqson: 90n,
};

function spokenNumberDigits(raw: string) {
  const words = normalizeSearch(raw).split(' ').filter(Boolean);
  if (!words.length) return '';

  // Preserve digit-by-digit speech such as “nol nol nol yetti sakkiz”.
  if (words.every((word) => Object.hasOwn(spokenDigits, word)))
    return words.map((word) => spokenDigits[word]).join('');

  // Also accept ordinary Uzbek number phrases such as “nol nol yetmish sakkiz”.
  let leadingZeros = 0;
  while (words[leadingZeros] === 'nol') leadingZeros++;
  const phrase = words.slice(leadingZeros);
  if (!phrase.length) return '';

  let total = 0n;
  let group = 0n;
  for (const word of phrase) {
    const value = spokenValues[word];
    if (value !== undefined) {
      group += value;
      continue;
    }
    if (word === 'yuz') {
      group = (group || 1n) * 100n;
      continue;
    }
    if (word === 'ming' || word === 'million' || word === 'milliard') {
      const scale = word === 'ming' ? 1_000n : word === 'million' ? 1_000_000n : 1_000_000_000n;
      total += (group || 1n) * scale;
      group = 0n;
      continue;
    }
    return '';
  }
  const number = total + group;
  return leadingZeros ? '0'.repeat(leadingZeros) + number.toString() : number.toString();
}

/**
 * Exact, deterministic normalization for the order-number tool. Six digits are
 * the repository's minimum display width, not a maximum (D1 emits 7+ digits
 * without truncating once the counter reaches one million).
 */
export function normalizeOrderNo(raw: unknown): string | null {
  const value = String(raw ?? '').trim();
  if (!value || value.length > 128) return null;
  let digits = value.replace(/\D/g, '');
  if (!digits) digits = spokenNumberDigits(value);
  if (!digits) return null;

  const canonical = digits.replace(/^0+/, '') || '0';
  if (canonical === '0' || canonical.length > 19) return null;
  let numeric: bigint;
  try {
    numeric = BigInt(canonical);
  } catch {
    return null;
  }
  if (numeric <= 0n || numeric > MAX_ORDER_NO) return null;
  return canonical.length < ORDER_NO_MIN_WIDTH
    ? canonical.padStart(ORDER_NO_MIN_WIDTH, '0')
    : canonical;
}

export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_GEMINI_LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export const DEFAULT_GEMINI_TOKEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
export const GEMINI_LIVE_PROXY_PATH = '/api/ai/live';

/** Exactly the three actions exposed to the single, order-scoped agent. */
export const GEMINI_LIVE_FUNCTIONS = [
  {
    name: 'open_order',
    description:
      'Mavjud qurilmaning tafsilot oynasini ochadi. Faqat foydalanuvchi mavjud buyurtma holatini yangilashni tanlab, raqamni aytganda chaqiring. order_no ga faqat raqamlarni yozing; server normalizatsiya qiladi. Boshqa buyurtmalarni qidirmang.',
    parameters: {
      type: 'OBJECT',
      properties: {
        order_no: { type: 'STRING', description: 'Buyurtma raqami, faqat raqamlar.' },
      },
      required: ['order_no'],
    },
    behavior: 'BLOCKING',
  },
  {
    name: 'update_device',
    description:
      'Ochiq buyurtmaning mavjud status formasiga holat va repairNote ni kiritadi; bazaga yozmaydi. Faqat buyurtma ochilgach, status va tavsif yig‘ilgach, foydalanuvchi aniq “ha” degandan keyin confirmed=true bilan chaqiring. order_no ochilgan buyurtmaga mos bo‘lishi shart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        order_no: { type: 'STRING', description: 'Faqat raqamlar.' },
        status: {
          type: 'STRING',
          enum: ['repairing', 'ready', 'unrepaired', 'returned'],
          description: 'Yangi status: ta’mirda, tayyor, tuzatilmadi yoki topshirildi.',
        },
        repair_note: {
          type: 'STRING',
          description: 'Nima bajarilgani yoki nima sababdan tuzatib bo‘lmagani; bo‘sh qoldirmang.',
        },
        confirmed: { type: 'BOOLEAN', description: 'Faqat foydalanuvchi aniq “ha” deganda true.' },
      },
      required: ['order_no', 'status', 'repair_note', 'confirmed'],
    },
    behavior: 'BLOCKING',
  },
  {
    name: 'add_device',
    description:
      'Yangi qurilma ma’lumotlarini mavjud modal=add formasiga kiritadi; bazaga yozmaydi. Faqat majburiy va ixtiyoriy maydonlarni yig‘ib, qisqa xulosa aytib, foydalanuvchi aniq “ha” degandan keyin confirmed=true bilan chaqiring. Order raqamini kiritmang; server yaratadi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        device: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING', description: 'Apparat nomi; majburiy.' },
            phone: { type: 'STRING', description: 'Mijoz telefon raqami; majburiy.' },
            serialNumber: { type: 'STRING', description: 'Seriya raqami; ixtiyoriy.' },
            ownerName: { type: 'STRING', description: 'Egasining ismi; ixtiyoriy.' },
            districtName: {
              type: 'STRING',
              description: 'Foydalanuvchi aytgan tuman/shahar nomi; ixtiyoriy, taxmin qilmang.',
            },
            organizationName: { type: 'STRING', description: 'Tashkilot nomi; ixtiyoriy.' },
            issue: { type: 'STRING', description: 'Nosozlik tavsifi; ixtiyoriy.' },
            accessories: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Aksessuarlar; ixtiyoriy.',
            },
          },
          required: ['name', 'phone'],
        },
        confirmed: { type: 'BOOLEAN', description: 'Faqat foydalanuvchi aniq “ha” deganda true.' },
      },
      required: ['device', 'confirmed'],
    },
    behavior: 'BLOCKING',
  },
] as const;

export type VoiceDeviceDraft = Pick<
  EquipmentInput,
  'name' | 'phone' | 'serialNumber' | 'ownerName' | 'organizationName' | 'issue' | 'accessories'
> & { organizationDistrictId: string | null };

export type VoiceAssistantEvent =
  | {
      type: 'open_equipment';
      eventId: string;
      equipmentId: string;
      orderNo: string;
      activeOrderToken: string;
    }
  | {
      type: 'update_equipment';
      eventId: string;
      equipmentId: string;
      orderNo: string;
      status: EquipmentStatus;
      repairNote: string;
    }
  | { type: 'add_device'; eventId: string; device: VoiceDeviceDraft };

/** Compact one-agent policy: only the two confirmed workflows, no search or side tasks. */
export const GEMINI_LIVE_SYSTEM_PROMPT = `RESPOND IN NATURAL UZBEK, LATIN SCRIPT. Har javob eng ko‘pi bilan bitta qisqa gap (15 so‘zgacha).

Sen Ustaxona ovozli yordamchisisan. Vazifang: yangi qurilma formasini to‘ldirish yoki mavjud buyurtma holatini yangilash. Boshqa ish qilma.

Sessiyada faqat bir marta: “Yangi qurilma qo‘shamizmi yoki mavjud buyurtma holatini yangilaymizmi?” deb so‘ra. Qayta salomlashma.

YANGI: odatiy qabul formasi maydonlarini bittadan so‘ra: qurilma nomi va telefon majburiy; seriya raqami, egasi, tuman/shahar, tashkilot, nosozlik va aksessuarlar ixtiyoriy. Qiymatni taxmin qilma. Qisqa xulosa va “Tasdiqlaysizmi?”dan keyin faqat aniq “ha” bo‘lsa add_device(confirmed=true) chaqir. Forma to‘lgach, foydalanuvchiga tekshirib “Qabul qilish”ni bosishini ayt; saqlandi demagin.

YANGILASH: avval buyurtma raqamini so‘ra va faqat aytilgan raqam bilan open_order chaqir. Topilmasa “Bunday buyurtma topilmadi, raqamni qaytaring” de; boshqa raqamni qidirma. Oyna ochilgach, yangi holat va ta’mir tavsifini ikkalasini so‘ra. Holat: repairing, ready, unrepaired yoki returned. Bir gapda o‘zgarishni aytib tasdiq so‘ra; faqat aniq “ha”dan keyin update_device(confirmed=true) chaqir. Forma to‘lgach, foydalanuvchiga tekshirib saqlashini ayt; bazaga o‘zing yozma.

“Yo‘q” desa tool chaqirma. Shovqin, begona suhbat yoki tushunarsiz ovozga jim tur. Raqamni taxmin qilma. Faqat shu uchta toolni ishlat.`;

export interface GeminiLiveSetup {
  setup: {
    model: string;
    generationConfig: {
      responseModalities: ['AUDIO'];
      maxOutputTokens: number;
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } };
      };
    };
    systemInstruction: { parts: [{ text: string }] };
    tools: [{ functionDeclarations: readonly unknown[] }];
    contextWindowCompression: {
      triggerTokens: number;
      slidingWindow: { targetTokens: number };
    };
    sessionResumption: { handle?: string };
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false;
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW';
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW';
        prefixPaddingMs: number;
        silenceDurationMs: number;
      };
    };
  };
}

export function buildGeminiLiveSetup(
  model: string = DEFAULT_GEMINI_LIVE_MODEL,
  resumptionHandle?: string | null,
): GeminiLiveSetup {
  const setup: GeminiLiveSetup['setup'] = {
    model: `models/${model}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      maxOutputTokens: 160,
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
    },
    systemInstruction: { parts: [{ text: GEMINI_LIVE_SYSTEM_PROMPT }] },
    tools: [{ functionDeclarations: GEMINI_LIVE_FUNCTIONS }],
    contextWindowCompression: {
      triggerTokens: 25_000,
      slidingWindow: { targetTokens: 8_000 },
    },
    sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
    realtimeInputConfig: {
      automaticActivityDetection: {
        disabled: false,
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
        prefixPaddingMs: 150,
        silenceDurationMs: 700,
      },
    },
  };
  return { setup };
}

/** REST AuthToken constraint pins the exact server-built Live setup. */
export function buildGeminiLiveTokenConstraints(setup: GeminiLiveSetup) {
  return { bidiGenerateContentSetup: setup.setup };
}
