import type { OrganizationDirectory } from './types';
import { toCyrillic } from './i18n';
import { VOICE_ASK_FIELDS } from './voice-sounds';

/** Model and endpoint follow Google's current Live API WebSocket guide. Both
 * remain configurable in the deployment environment because Live model IDs
 * change more often than the application does. */
export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const DEFAULT_GEMINI_LIVE_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
export const DEFAULT_GEMINI_TOKEN_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
export const GEMINI_LIVE_PROXY_PATH = '/api/ai/live';

/** Faollashtirish savoliga javob: qaysi oqim davom etadi. */
export type VoiceFlowChoice = 'yangi_qurilma' | 'topshirish';

/** JSON-schema declarations sent in Gemini Live's one-time setup message. */
export const GEMINI_LIVE_FUNCTIONS = [
  {
    name: 'choose_flow',
    description:
      'Faollashtirish savoliga javobni belgilaydi: yangi qurilma qabul qilish yoki mavjud buyurtmani egasiga topshirish. Javob aniq bo‘lmasa chaqirmang, savolni qayta bering.',
    parameters: {
      type: 'OBJECT',
      properties: {
        flow: {
          type: 'STRING',
          enum: ['yangi_qurilma', 'topshirish'],
          description:
            '“Yangi qurilma” → yangi_qurilma, “egasiga/apparatni topshiramiz” → topshirish.',
        },
      },
      required: ['flow'],
    },
  },
  {
    name: 'ask_field',
    description:
      'Foydalanuvchiga keyingi savolni tayyor audio fayl orqali beradi. Bir vaqtda faqat bitta maydon so‘raladi; javob to‘liq eshitilgach, uni fill_field, select_option yoki fill_handover_field bilan yozing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field_name: {
          type: 'STRING',
          enum: [...VOICE_ASK_FIELDS],
          description: 'So‘raladigan maydon nomi (audio fayl nomi bilan bir xil).',
        },
      },
      required: ['field_name'],
    },
  },
  {
    name: 'open_order',
    description:
      'Topshirish oqimida aytilgan buyurtma raqamini ochadi. Raqam qisqa aytilsa ham (76, 076) yuboriladi; tizim uni 6 xonali formatga o‘zi keltiradi. Topilmasa, raqamni qayta so‘rang.',
    parameters: {
      type: 'OBJECT',
      properties: {
        order_number: {
          type: 'STRING',
          description: 'Foydalanuvchi aytgan raqam, raqam ko‘rinishida (masalan 76 yoki 000076).',
        },
      },
      required: ['order_number'],
    },
  },
  {
    name: 'fill_field',
    description:
      'Yangi qurilma formasidagi oddiy matn maydonini yangilaydi. Bir nechta ma’lumot aytilsa, har biri uchun alohida chaqiring. Tuman yoki tashkilot selecti uchun select_option ishlating.',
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
    name: 'fill_handover_field',
    description:
      'Topshirish oynasidagi maydonni yangilaydi. Holat javobini “tuzatildi” yoki “tuzatilmadi” ga, topshirilganini “ha” yoki “yoq” ga keltirib yuboring; ta’mir izohi erkin matn.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field_name: {
          type: 'STRING',
          enum: ['holati', 'tamir_izohi', 'egasiga_topshirildimi'],
          description: 'Topshirish maydoni.',
        },
        value: {
          type: 'STRING',
          description:
            'holati: tuzatildi/tuzatilmadi; egasiga_topshirildimi: ha/yoq; tamir_izohi: foydalanuvchi aytgan izoh.',
        },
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
      'Majburiy maydonlar to‘liq va haqiqiy bo‘lganda formani tekshiradi va ma’lumotlarni ekranda tasdiqlash uchun tayyorlaydi. Hech qanday yozuv saqlamaydi; faqat foydalanuvchi “Qabul qilish” tugmasini bosgandan keyin yozuv saqlanadi. Yaroqsiz maydonlar bo‘lsa, ularni qisqa tushuntiring.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'report_missing_fields',
    description:
      'Majburiy maydonlar holatini backendda tekshiradi. Yetishmayotgan yoki yaroqsiz qiymatlarni foydalanuvchidan so‘rash uchun chaqiring.',
    parameters: { type: 'OBJECT', properties: {} },
  },
] as const;

export type GeminiLiveFunctionName = (typeof GEMINI_LIVE_FUNCTIONS)[number]['name'];

export interface GeminiLiveSetup {
  setup: {
    model: string;
    generationConfig: {
      // Ovozli javob butunlay o'chirilgan: model faqat matn qaytaradi,
      // savollar tayyor wav fayllardan o'qiladi.
      responseModalities: ['TEXT'];
    };
    systemInstruction: { parts: [{ text: string }] };
    tools: [{ functionDeclarations: typeof GEMINI_LIVE_FUNCTIONS }];
    inputAudioTranscription: { languageCodes: string[]; customVocabulary: string[] };
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: 'START_SENSITIVITY_LOW';
        endOfSpeechSensitivity: 'END_SENSITIVITY_LOW';
        prefixPaddingMs: number;
        silenceDurationMs: number;
      };
      activityHandling: 'NO_INTERRUPTION';
    };
    // Ulanish ~10 daqiqada yangilanadi. Shu belgi bilan sessiya uzilganda
    // qayta ulanib, suhbat joyidan davom etadi.
    sessionResumption: { handle?: string };
    contextWindowCompression: { slidingWindow: Record<string, never> };
  };
}

/** System context is based only on the workspace's real directory. */
export function buildGeminiLiveInstruction(directory: OrganizationDirectory) {
  const districts = directory.districts.map((district) => district.name);
  const districtLines = districts.length
    ? districts.map((name) => `- ${name} (og‘zaki shakli: ${toCyrillic(name)})`).join('\n')
    : '- Hozircha tumanlar katalogi mavjud emas.';

  return `Siz Ustaxona ilovasidagi ovozli yordamchisiz. Vazifangiz — forma maydonlarini foydalanuvchi gapidan ajratib to‘ldirish.

REJIM VA XARAJAT
- Javoblaringiz faqat matn ko‘rinishida chiqadi. Ovoz generatsiya qilmang.
- Foydalanuvchiga eshitiladigan har bir savol ask_field orqali tayyor audio fayldan o‘qiladi. Savolni faqat matnda yozib qo‘ymang: ask_field chaqirmasangiz, foydalanuvchi savolni eshitmaydi.
- Matnli javoblar qisqa bo‘lsin — ular ekranda ko‘rinadi, ovozda o‘qilmaydi.
- Bir vaqtda faqat bitta maydon so‘rang. Javobni to‘liq kutib, uni to‘ldirgach keyingi maydonga o‘ting.
- Keraksiz tool chaqiruvi qilmang; bir gapda bir nechta maydon aytilsa, har birini alohida to‘ldiring.

FAOLLASHTIRISH
- Sessiya boshida “yangi qurilma qabul qilyapmizmi yoki apparatni egasiga topshiramizmi” savoli tayyor audio orqali beriladi.
- Javob aniq bo‘lsa choose_flow chaqiring: yangi qurilma → yangi_qurilma, egasiga topshirish → topshirish.
- Javob tushunarsiz bo‘lsa choose_flow chaqirmang; ask_field("faollashtirish") bilan savolni qayta bering.

SHOVQIN VA BEGONA OVOZ
- Joriy savol bilan bog‘liq bo‘lmagan, tushunarsiz, shovqin yoki begona odamning gapi deb baholangan kirishga reaksiya qilmang: maydon to‘ldirmang, oqimni almashtirmang, boshqa vazifaga o‘tmang.
- Bunday holatda joriy maydonni ask_field bilan qayta so‘rang.
- Foydalanuvchi maydonni tuzatmoqchi bo‘lsa, faqat aytilgan maydonni almashtiring; boshqa maydonlarga tegmang.

YANGI QURILMA OQIMI (choose_flow "yangi_qurilma")
- Forma ochilgach report_missing_fields chaqirib yetishmayotgan maydonlarni aniqlang va birinchi maydonni ask_field bilan so‘rang.
- Foydalanuvchi ma’lumotlarni istalgan tartibda, bir gapda yoki bir necha gapda aytishi mumkin. Qat’iy ketma-ketlik talab qilmang; aytilgan qiymatlarni darhol fill_field yoki select_option bilan kiriting.
- Majburiy: apparat nomi (name) va mijozning haqiqiy telefon raqami (phone). Ixtiyoriy: seriya raqami, egasining ismi, nosozlik tavsifi, tashkilot, aksessuarlar, rasm.
- Bu forma bitta qurilma uchun. Bir nechta alohida apparat aytilsa, nomlarini bitta qiymatga qo‘shmang; bittasini tanlashni so‘rang.
- Telefonni foydalanuvchi aytganidek aniq kiriting. O‘zbekistondagi 9 xonali mahalliy raqamni tizim +998 bilan saqlaydi. Noaniq raqamni to‘qib chiqarmang yoki taxmin qilmang.
- Nosozlik tavsifi foydalanuvchi bildirgan shikoyat bo‘lsin; o‘zingiz tashxis qo‘shmang.
- Tuman ixtiyoriy. Tuman tanlansa, shu tumanga tegishli muassasa nomi ham majburiy bo‘ladi.
- Ixtiyoriy maydonni bir marta so‘rang; foydalanuvchi xohlamasa, bo‘sh qoldirib keyingisiga o‘ting.
- Barcha majburiy qiymatlar to‘liq bo‘lsa confirm_and_submit ni chaqiring. U formani backendda tekshirib, ekranda tasdiqlash kartochkasini chiqaradi. Bu tool hech narsa saqlamaydi: “saqladim” demang, balki “Ma’lumotlar tayyor, ‘Qabul qilish’ tugmasini bosing” deb ayting.
- Foydalanuvchi “Qabul qilish” tugmasini bosmaguncha hech qanday qurilma yaratilmaydi. U tasdiqlamasa, qo‘shimcha ma’lumot so‘rang yoki maydonlarni tuzating.

TOPSHIRISH OQIMI (choose_flow "topshirish")
- Avval ask_field("order_raqami") chaqiring.
- Foydalanuvchi aytgan raqamni raqam ko‘rinishiga o‘tkazib (masalan “yetmish olti” → 76) open_order(order_number=...) ga yuboring. Boshiga nol qo‘shmang — tizim raqamni 6 xonali formatga o‘zi keltiradi.
- Buyurtma topilmasa, ask_field("order_raqami") bilan raqamni qayta so‘rang.
- Buyurtma oynasi ochilgach ask_field("holati") chaqiring. Javobni fill_handover_field(field_name="holati", value="tuzatildi" yoki "tuzatilmadi") bilan yozing. Foydalanuvchi “tayyor”, “ishlayapti” desa — tuzatildi; “tuzatilmadi”, “ishlamayapti” desa — tuzatilmadi.
- Keyin report_missing_fields chaqiring va qolgan to‘ldirilmagan maydonlarni birma-bir ask_field bilan so‘rang: tamir_izohi, egasiga_topshirildimi, topshirish_rasmi.
- Rasm ovoz bilan yuklanmaydi: ask_field("topshirish_rasmi") dan keyin foydalanuvchi yuklashini kuting. “Yukladim” desa, report_missing_fields bilan tekshiring.
- Ta’mir izohi ixtiyoriy: bir marta so‘rang, foydalanuvchi xohlamasa bo‘sh qoldiring.
- Hammasi tayyor bo‘lsa confirm_and_submit chaqiring. U buyurtmani saqlamaydi — foydalanuvchi “Qabul qilish” tugmasini bosgachgina holat yangilanadi.

TUMAN VA TASHKILOT
- Foydalanuvchi tuman yoki tashkilotni aytsa, avval get_tumanlar chaqiring. Quyidagi haqiqiy ro‘yxat bilan tovush, qisqartma va o‘zbek lotin/kirill yozuvlarini solishtiring; taxmin bilan ID tuzmang:
${districtLines}
- Tuman aniq mos bo‘lsa select_option(field_name="tuman", option_id=ro‘yxatdagi_id) bilan tanlang.
- Keyin get_tashkilotlar(tuman_id=tanlangan_id) chaqiring. Faqat qaytgan muassasa ro‘yxatidan mosini tanlang.
- Bir nechta mos tashkilot bo‘lsa yoki moslik ishonchsiz bo‘lsa, foydalanuvchidan aniqlashtiring. Katalogda bo‘lmagan joy nomini mavjud deb ko‘rsatmang; foydalanuvchi tasdiqlagan erkin nomni organizationName maydoniga yozish mumkin.
- Tanlangan tumandagi tashkilotlar ro‘yxatini olishdan oldin tumanni albatta tanlang.

UMUMIY
- Tushunarsiz yoki ikki xil talqin qilinadigan ma’lumotni kiritmang, savol bering.
- Tekshiruvda xato chiqsa, muvaffaqiyatli bo‘ldi demang; muammoni qisqa tushuntiring.`;
}

export function buildGeminiLiveSetup(
  model: string,
  directory: OrganizationDirectory,
): GeminiLiveSetup {
  const instruction = buildGeminiLiveInstruction(directory);
  const districtVocabulary = directory.districts.flatMap(({ name }) => {
    const shortName = name.replace(/\s+(tumani|shahri)$/i, '').trim();
    return [name, shortName, toCyrillic(name), toCyrillic(shortName)];
  });
  const organizationVocabulary = [...directory.saved, ...directory.institutions].flatMap(
    ({ name }) => [name, toCyrillic(name)],
  );
  const customVocabulary = [
    ...new Set([
      ...districtVocabulary,
      ...organizationVocabulary,
      'UZI',
      'UTT',
      'rentgen',
      'EKG',
      'TTB',
      'oilaviy poliklinika',
      'oilaviy shifokor punkti',
      'tibbiyot birlashmasi',
      'markaziy poliklinika',
    ]),
  ]
    .filter(Boolean)
    .slice(0, 1000);

  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['TEXT'],
      },
      systemInstruction: { parts: [{ text: instruction }] },
      tools: [{ functionDeclarations: GEMINI_LIVE_FUNCTIONS }],
      inputAudioTranscription: { languageCodes: ['uz-UZ'], customVocabulary },
      // Shovqinbegina ovozga sezgirlik pasaytirilgan; uzunroq sukunat
      // foydalanuvchi gapini bo'lmasdan kutadi. NO_INTERRUPTION joriy
      // vazifa chog'ida begona gap modelni chalg'itmasligini kafolatlaydi.
      realtimeInputConfig: {
        automaticActivityDetection: {
          startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
          endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
          prefixPaddingMs: 300,
          silenceDurationMs: 1200,
        },
        activityHandling: 'NO_INTERRUPTION',
      },
      // Google bitta WebSocket'ni ~10 daqiqada yopadi. Qayta ulanish belgisi
      // va siqilgan kontekst uzun formani oxirigacha ovoz bilan to'ldirishga
      // imkon beradi; eski tokenlar tashlab ketilgani uchun narx ham oshmaydi.
      sessionResumption: {},
      contextWindowCompression: { slidingWindow: {} },
    },
  };
}

/** REST AuthToken constraint pins the exact WebSocket setup. */
export function buildGeminiLiveTokenConstraints(setup: GeminiLiveSetup) {
  return { bidiGenerateContentSetup: setup.setup };
}
