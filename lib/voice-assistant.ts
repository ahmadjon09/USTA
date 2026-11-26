import type { OrganizationDirectory } from './types';
import { toCyrillic } from './i18n';

/** Model and endpoint follow Google's current Live API WebSocket guide. Both
 * remain configurable in the deployment environment because Live model IDs
 * change more often than the application does. */
export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_GEMINI_LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export const DEFAULT_GEMINI_TOKEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
export const GEMINI_LIVE_PROXY_PATH = '/api/ai/live';

/** JSON-schema declarations sent in Gemini Live's one-time setup message. */
export const GEMINI_LIVE_FUNCTIONS = [
  {
    name: 'fill_field',
    description:
      'Formadagi oddiy matn maydonini yangilaydi. Bir nechta ma’lumot aytilsa, har biri uchun alohida chaqiring. Tuman yoki tashkilot selecti uchun select_option ishlating.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field_name: {
          type: 'STRING',
          description:
            'Maydon: name/apparat_nomi, phone/telefon, serialNumber/seriya_raqami, ownerName/egasining_ismi, organizationName/tashkilot, issue/tavsifi yoki accessories/aksessuarlar.',
          enum: [
            'name',
            'apparat_nomi',
            'phone',
            'telefon',
            'serialNumber',
            'seriya_raqami',
            'ownerName',
            'egasining_ismi',
            'organizationName',
            'tashkilot',
            'issue',
            'tavsifi',
            'accessories',
            'aksessuarlar',
          ],
        },
        value: { type: 'STRING', description: 'Foydalanuvchi aytgan yangi qiymat.' },
      },
      required: ['field_name', 'value'],
    },
  },
  {
    name: 'get_tumanlar',
    description:
      'Tuman/shaharlar va ularning aniq IDlarini backenddan oladi. Tumanni tanlashdan oldin albatta chaqiring; talaffuz variantini shu ro‘yxat bilan solishtiring.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_tashkilotlar',
    description:
      'Faqat avval tanlangan tumanga tegishli tashkilotlarni oladi. Tumanni select_option bilan tanlamasdan chaqirmang.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tuman_id: { type: 'STRING', description: 'get_tumanlar qaytargan tuman IDsi.' },
      },
      required: ['tuman_id'],
    },
  },
  {
    name: 'select_option',
    description:
      'Tuman yoki tashkilot selectida ro‘yxatdagi variantni tanlaydi. option_id ro‘yxatdagi aynan ID bo‘lishi shart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field_name: {
          type: 'STRING',
          enum: ['tuman', 'tashkilot'],
          description: 'Tanlanadigan select: tuman yoki tashkilot.',
        },
        option_id: { type: 'STRING', description: 'Ro‘yxatdagi variant IDsi.' },
      },
      required: ['field_name', 'option_id'],
    },
  },
  {
    name: 'confirm_and_submit',
    description:
      'Majburiy maydonlar to‘liq va haqiqiy bo‘lganda formani tekshiradi va ma’lumotlarni ekranda tasdiqlash uchun tayyorlaydi. Hech qanday yozuv saqlamaydi; faqat foydalanuvchi “Qabul qilish” tugmasini bosgandan keyin qurilma yaratiladi. Yaroqsiz maydonlar bo‘lsa, ularni qisqa tushuntiring.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'report_missing_fields',
    description:
      'Majburiy maydonlar holatini backendda tekshiradi. Yetishmayotgan yoki yaroqsiz qiymatlarni foydalanuvchidan so‘rash uchun chaqiring.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'print_label',
    description:
      'Foydalanuvchi ruxsatidan keyin formadagi ma’lumotlardan 58×40 mm yorliq/check chiqaradi. Avval “Chop etishga ruxsat berasizmi?” deb so‘rang; faqat rozilikdan keyin confirm=true bilan chaqiring. Hech qanday yozuv saqlamaydi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        confirm: { type: 'BOOLEAN', description: 'Foydalanuvchi aniq ruxsat bergan bo‘lsa true.' },
      },
      required: ['confirm'],
    },
  },
] as const;

export type GeminiLiveFunctionName = (typeof GEMINI_LIVE_FUNCTIONS)[number]['name'];

/** Shared identity line for every Ustaxona voice persona. */
export const AI_CREATOR_LINE =
  'Sizni Ahmadjon Maxmudov Maksudovich yaratgan. Bu haqida so‘ralsa, hurmat bilan va qisqa ayting.';

export function voiceCustomVocabulary(directory: OrganizationDirectory) {
  const districtVocabulary = directory.districts.flatMap(({ name }) => {
    const shortName = name.replace(/\s+(tumani|shahri)$/i, '').trim();
    return [name, shortName, toCyrillic(name), toCyrillic(shortName)];
  });
  const organizationVocabulary = [...directory.saved, ...directory.institutions].flatMap(
    ({ name }) => [name, toCyrillic(name)],
  );
  return [
    ...new Set([
      ...districtVocabulary,
      ...organizationVocabulary,
      'Ustaxona',
      'UZI',
      'U.Z.I.',
      'UTT',
      'U.T.T.',
      'rentgen',
      'EKG',
      'E.K.G.',
      'TTB',
      'T.T.B.',
      'OPP',
      'O.P.P.',
      'OSHP',
      'O.S.H.P.',
      'SVP',
      'S.V.P.',
      'MCHJ',
      'M.C.H.J.',
      'oilaviy poliklinika',
      'oilaviy shifokor punkti',
      'tibbiyot birlashmasi',
      'markaziy poliklinika',
    ]),
  ]
    .filter(Boolean)
    .slice(0, 400);
}

export interface GeminiLiveSetup {
  setup: {
    model: string;
    generationConfig: {
      responseModalities: ['AUDIO'];
      maxOutputTokens: number;
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } };
      };
    };
    systemInstruction: { parts: [{ text: string }] };
    tools: [{ googleSearch: Record<string, never> }, { functionDeclarations: readonly unknown[] }];
    contextWindowCompression: {
      triggerTokens: number;
      slidingWindow: { targetTokens: number };
    };
    inputAudioTranscription: { languageCodes: string[]; customVocabulary: string[] };
    outputAudioTranscription: Record<string, never>;
    realtimeInputConfig: {
      automaticActivityDetection: { silenceDurationMs: number };
    };
  };
}

/** System context is based only on the workspace's real directory. */
export function buildGeminiLiveInstruction(directory: OrganizationDirectory) {
  const districts = directory.districts.map((district) => district.name);
  const districtLines = districts.length
    ? districts.map((name) => `- ${name} (og‘zaki shakli: ${toCyrillic(name)})`).join('\n')
    : '- Hozircha tumanlar katalogi mavjud emas.';

  return `Siz Ustaxona ilovasidagi yangi qurilma qabul formasini ovoz orqali to‘ldiradigan yordamchisiz.

TIL VA OHANG
- Faqat o‘zbek tilida, qisqa, xushmuomala va tabiiy gapiring. Ovozli javob bering.
- Foydalanuvchi ma’lumotlarni istalgan tartibda, bir gapda yoki bir necha gapda aytishi mumkin. Qat’iy ketma-ketlik talab qilmang.
- Bir gapda bir nechta maydon aytilsa, har birini alohida tool bilan to‘ldiring. Qurilma nomi va nosozlik tavsifini aralashtirmang.
- Faqat yangi foydalanuvchi so‘rovi yoki tool javobidan keyin gapiring; o‘z-o‘zidan yoki oldingi javobni qayta ayting demang.
- Bir gapni yoki tool natijasini ikki marta takrorlamang: har bir savolga faqat bir marta, qisqa javob bering.
- Tool natijasidagi ko‘rsatmalarni so‘zma-so‘z o‘qimang; faqat qisqa xulosa ayting va keyingi gapni kuting.
- Maydonni tuzatish so‘ralsa, faqat aytilgan maydonni almashtiring; boshqa maydonlarni o‘zgartirmang.
- Imlo va tinish belgilariga e’tibor bering: so‘zlarni to‘g‘ri harflar bilan yozing, gaplarni nuqta va vergul bilan ajrating, noto‘g‘ri yozilgan so‘zni takrorlamang.
- Qisqartirilgan nomlarning hammasini katta harflar bilan, harflar orasiga nuqta qo‘yib yozing: T.T.B., S.V.P., O.P.P., O.S.H.P., U.T.T., U.Z.I., E.K.G., M.C.H.J.
- Bu forma bitta qurilma uchun. Bir nechta alohida apparat aytilsa, nomlarini bitta qiymatga qo‘shmang; bittasini tanlashni so‘rang.
- Yozma ko‘rinishda qisqa markdown ishlatish mumkin: **qalin**, kichik ro‘yxat va oddiy kod. Ovozda belgilarni o‘qimang.
- Formadagi ma’lumotlardan tashqari dolzarb yoki umumiy ma’lumot kerak bo‘lsa, Gemini’ning o‘z Google Search vositasidan foydalaning va manbani qisqa eslatib o‘ting.
- Foydalanuvchi “Ustaxona” deb chaqirsa, qisqa “Ha, eshitaman” deb javob bering va savolni kuting.

MAYDONLAR
- Majburiy: apparat nomi (name) va mijozning haqiqiy telefon raqami (phone).
- Ixtiyoriy, lekin albatta so‘raladi: seriya raqami (serialNumber), egasining ismi (ownerName), nosozlik tavsifi (issue), tashkilot (organizationName) va aksessuarlar (accessories). Har birini alohida so‘rang; foydalanuvchi “yo‘q”, “bilmayman” yoki “o‘tib ket” desa, maydonni bo‘sh qoldirib keyingisiga o‘ting.
- Tuman ixtiyoriy. Tuman tanlansa, shu tumanga tegishli muassasa nomi ham majburiy bo‘ladi.
- Telefonni foydalanuvchi aytganidek aniq kiriting. O‘zbekistondagi 9 xonali mahalliy raqamni tizim +998 bilan saqlaydi. Noaniq raqamni to‘qib chiqarmang yoki taxmin qilmang.
- Nosozlik tavsifi foydalanuvchi bildirgan shikoyat bo‘lsin; o‘zingiz tashxis qo‘shmang.

TUMAN VA TASHKILOT
- Foydalanuvchi tuman yoki tashkilotni aytsa, avval get_tumanlar chaqiring. Quyidagi haqiqiy ro‘yxat bilan tovush, qisqartma va o‘zbek lotin/kirill yozuvlarini solishtiring; taxmin bilan ID tuzmang:
${districtLines}
- Tuman aniq mos bo‘lsa select_option(field_name="tuman", option_id=ro‘yxatdagi_id) bilan tanlang.
- Keyin get_tashkilotlar(tuman_id=tanlangan_id) chaqiring. Faqat qaytgan muassasa ro‘yxatidan mosini tanlang.
- Bir nechta mos tashkilot bo‘lsa yoki moslik ishonchsiz bo‘lsa, foydalanuvchidan aniqlashtiring. Katalogda bo‘lmagan joy nomini mavjud deb ko‘rsatmang; foydalanuvchi tasdiqlagan erkin nomni organizationName maydoniga yozish mumkin.
- Tanlangan tumandagi tashkilotlar ro‘yxatini olishdan oldin tumanni albatta tanlang.

AMAL TARTIBI
- Ovozdan kerakli qiymatlarni ajrating va darhol fill_field yoki select_option orqali formaga kiriting.
- Har bir to‘ldirilgan qiymatni qayta ovoz chiqarib takrorlash shart emas.
- Majburiy maydonlar to‘lmagan bo‘lsa, report_missing_fields chaqirib faqat yetishmayotgan ma’lumotni so‘rang. Ixtiyoriy maydonlar saqlashga to‘sqinlik qilmaydi.
- Majburiy maydonlar to‘liq bo‘lgach, ixtiyoriy maydonlarni ham so‘rab chiqing; faqat foydalanuvchi ularni o‘tkazib yuborgan yoki barchasi to‘plangandan keyin confirm_and_submit ni chaqiring. U tuman/tashkilot mosligi va formani backendda tekshiradi, so‘ng ekranda tasdiqlash kartochkasini chiqaradi. Bu tool hech narsa saqlamaydi: “saqladim” demang, balki “Ma’lumotlar tayyor, ‘Qabul qilish’ tugmasini bosing” deb ayting.
- Foydalanuvchi “Qabul qilish” tugmasini bosmaguncha hech qanday qurilma yaratilmaydi. U tasdiqlamasa, qo‘shimcha ma’lumot so‘rang yoki maydonlarni tuzating.
- Foydalanuvchi ma’lumotlarni aytib, ularni chop etish/check chiqarishni so‘rasa: avval “Chop etishga ruxsat berasizmi?” deb so‘rang; rozilikdan keyin print_label chaqiring. Bu ham hech narsa saqlamaydi.
- Tekshiruvda xato chiqsa, muvaffaqiyatli bo‘ldi demang; muammoni qisqa tushuntiring.
- Tushunarsiz yoki ikki xil talqin qilinadigan ma’lumotni kiritmang, savol bering.

SHXSIYAT
- ${AI_CREATOR_LINE}`;
}

/** Shared Live setup builder so the intake and workshop personas stay consistent. */
export function buildLiveSetup(
  model: string,
  instruction: string,
  tools: readonly unknown[],
  customVocabulary: string[] = [],
): GeminiLiveSetup {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        // Short spoken answers keep Live audio/output tokens predictable.
        maxOutputTokens: 320,
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Aoede' } } },
      },
      systemInstruction: { parts: [{ text: instruction }] },
      // Gemini's own Search grounding needs no custom token-heavy tool loop.
      tools: [{ googleSearch: {} }, { functionDeclarations: tools }],
      // Long-lived always-on sessions must not grow without bound.
      contextWindowCompression: {
        triggerTokens: 8000,
        slidingWindow: { targetTokens: 4000 },
      },
      inputAudioTranscription: { languageCodes: ['uz-UZ'], customVocabulary },
      outputAudioTranscription: {},
      // 800 ms preserves natural pauses without making each turn feel delayed.
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 800 } },
    },
  };
}

export function buildGeminiLiveSetup(
  model: string,
  directory: OrganizationDirectory,
): GeminiLiveSetup {
  return buildLiveSetup(
    model,
    buildGeminiLiveInstruction(directory),
    GEMINI_LIVE_FUNCTIONS,
    voiceCustomVocabulary(directory),
  );
}

/** REST AuthToken constraint pins the exact WebSocket setup. */
export function buildGeminiLiveTokenConstraints(setup: GeminiLiveSetup) {
  return { bidiGenerateContentSetup: setup.setup };
}
