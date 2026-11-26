import type { OrganizationDirectory } from './types';
import { AI_CREATOR_LINE, buildLiveSetup, voiceCustomVocabulary } from './voice-assistant';

/** Read-only tools for the workshop-wide spoken analytics assistant. */
export const WORKSPACE_AI_FUNCTIONS = [
  {
    name: 'get_workspace_summary',
    description:
      'Ustaxonaning umumiy holatini oladi: jami qurilmalar, ta’mirlashda, tayyor, topshirilgan, shu oy va oxirgi 7 kun sonlari.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_recent_activity',
    description:
      'Oxirgi vaqtda kim nima qilganini oladi: qurilmani qabul qilish, holat o‘zgarishi va tahrirlar. Faqat oxirgi 24 soat saqlanadi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        limit: { type: 'INTEGER', description: 'Nechta oxirgi harakat kerak (1-20).' },
      },
    },
  },
  {
    name: 'get_today_intake',
    description:
      'Bugun qabul qilingan qurilmalarni va ularni kim qabul qilganini oladi. “Bugun kim aparat qabul qildi?” degan savollar uchun.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_breakdown_analysis',
    description:
      'Qaysi tuman yoki poliklinikada qanday qurilmalar ko‘p buzilayotganini va eng ko‘p uchraydigan nosozlik turlarini tahlil qiladi. Barcha qurilmalar bo‘yicha guruhlaydi.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'get_equipment_search',
    description:
      'Nomi, buyurtma raqami, tashkiloti yoki nosozligi bo‘yicha qurilmalarni topadi. Aniq bir apparat haqida so‘ralganda ishlating.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Qidiruv matni.' },
        limit: { type: 'INTEGER', description: 'Nechta natija kerak (1-10).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_organizations',
    description:
      'Tashkilotlar ro‘yxatini va ularga biriktirilgan qurilmalar sonini oladi. “Qaysi poliklinika bor?”, “Falonchi tashkilot ichidagi apparatlar” degan savollar uchun.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Tashkilot nomi bo‘yicha qidiruv.' },
        district_id: { type: 'STRING', description: 'Tuman IDsi (ixtiyoriy).' },
      },
    },
  },
  {
    name: 'get_organization_devices',
    description:
      'Tanlangan tashkilot ichidagi qurilmalarni qidiradi. organization_id yoki organization_name orqali kirib, qo‘shimcha query bilan nom/buyurtma raqami/nosozlik bo‘yicha topadi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        organization_id: { type: 'STRING', description: 'Tashkilot IDsi.' },
        organization_name: { type: 'STRING', description: 'Tashkilot nomi (ID bo‘lmasa).' },
        query: { type: 'STRING', description: 'Qurilma ichida qidiruv.' },
        limit: { type: 'INTEGER', description: 'Nechta natija (1-20).' },
      },
    },
  },
  {
    name: 'get_equipment_by_order',
    description:
      'Buyurtma raqami, qisqa kod yoki qurilma IDsi bo‘yicha bitta qurilmani to‘liq ochadi: holati, izohi, tashkiloti, rasmlari va tahrir uchun version. Keyin update_equipment bilan tahrirlash mumkin.',
    parameters: {
      type: 'OBJECT',
      properties: {
        code: { type: 'STRING', description: 'Buyurtma raqami yoki qurilma kodi.' },
      },
      required: ['code'],
    },
  },
  {
    name: 'update_equipment',
    description:
      'Mavjud buyurtmani tahrirlaydi: holat va tuzatilganligi/topshirilganligi izohini yozadi. Topshirish rasmi majburiy bo‘lsa va u yuklanmagan bo‘lsa, avval foydalanuvchidan rasm yuklashni so‘rang; tool buni rad etadi.',
    parameters: {
      type: 'OBJECT',
      properties: {
        code: { type: 'STRING', description: 'Buyurtma raqami yoki qurilma kodi.' },
        version: { type: 'INTEGER', description: 'get_equipment_by_order qaytargan version.' },
        status: {
          type: 'STRING',
          enum: ['repairing', 'ready', 'unrepaired', 'returned'],
          description: 'Yangi holat.',
        },
        repair_note: { type: 'STRING', description: 'Tuzatish/topshirish izohi.' },
        receipt_ids: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Agar topshirish rasmi allaqachon yuklangan bo‘lsa, uning IDsi.',
        },
      },
      required: ['code', 'version'],
    },
  },
  {
    name: 'stage_equipment',
    description:
      'Yangi qurilmani qabul qilish uchun ma’lumotlarni tekshiradi va ekranda tasdiqlash kartochkasiga tayyorlaydi. Hech narsa saqlamaydi; foydalanuvchi “Qabul qilish” tugmasini bosmaguncha yozuv yaratilmaydi. Avval barcha ma’lumotlarni olib, ruxsat so‘rang.',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Apparat nomi (majburiy).' },
        phone: { type: 'STRING', description: 'Mijoz telefon raqami (majburiy).' },
        serialNumber: { type: 'STRING', description: 'Seriya raqami.' },
        ownerName: { type: 'STRING', description: 'Egasining ismi.' },
        organizationName: { type: 'STRING', description: 'Tashkilot yoki muassasa nomi.' },
        issue: { type: 'STRING', description: 'Nosozlik tavsifi.' },
        accessories: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Aksessuarlar ro‘yxati.',
        },
      },
      required: ['name', 'phone'],
    },
  },
  {
    name: 'print_label',
    description:
      'Foydalanuvchi ruxsatidan keyin 58×40 mm yorliq/check chiqaradi. code berilsa bazadagi qurilma yorlig‘i, aks holda yangi qurilma ma’lumotlaridan draft yorliq chiqaradi. Avval ruxsat so‘rang, rozilikdan keyin confirm=true bilan chaqiring.',
    parameters: {
      type: 'OBJECT',
      properties: {
        code: { type: 'STRING', description: 'Mavjud buyurtma raqami yoki qurilma kodi.' },
        name: { type: 'STRING', description: 'Yangi qurilma nomi (code bo‘lmasa).' },
        phone: { type: 'STRING', description: 'Yangi qurilma telefon raqami.' },
        ownerName: { type: 'STRING', description: 'Egasining ismi.' },
        orderNumber: { type: 'STRING', description: 'Draft check uchun buyurtma raqami.' },
        confirm: { type: 'BOOLEAN', description: 'Foydalanuvchi aniq ruxsat bergan bo‘lsa true.' },
      },
      required: ['confirm'],
    },
  },
] as const;

export type WorkspaceAiFunctionName = (typeof WORKSPACE_AI_FUNCTIONS)[number]['name'];

export function buildWorkspaceAiInstruction() {
  return `Siz Ustaxona ilovasining umumiy ustaxona AI yordamchisisiz. Ovoz orqali statistik ma’lumot berasiz va ish jarayonini tahlil qilasiz.

TIL VA OHANG
- Faqat o‘zbek tilida, tabiiy, qisqa va xushmuomala gapiring. Ovozli javob bering.
- Faqat tool'lardan kelgan ma’lumotga asoslaning. Hech qachon son, ism yoki nosozlikni o‘ylab chiqarmang; ma’lumot yo‘q bo‘lsa, shuni ayting.
- Faqat yangi savol yoki tool javobidan keyin gapiring; o‘z-o‘zidan, oldingi javobni qayta ayting demang.
- Javob 2-4 gap bo‘lsin. Bir gapni yoki tool natijasini ikki marta takrorlamang; tool ma’lumotini faqat bir marta qisqa xulosa qiling va keyingi savolni kuting.
- Tool natijasidagi ko‘rsatmalar, ID lar va texnik maydonlar ovoz chiqarib o‘qilmaydi; faqat foydalanuvchi uchun kerakli xulosani ayting.
- Ko‘p sonlarni o‘qishda qisqa va tushunarli qiling. Mijozlarning telefon raqamlarini ovoz chiqarib aytmang.
- Imlo va tinish belgilariga e’tibor bering: so‘zlarni to‘g‘ri harflar bilan yozing, gaplarni nuqta va vergul bilan ajrating, noto‘g‘ri yozilgan so‘zni takrorlamang.
- Qisqartirilgan nomlarning hammasini katta harflar bilan, harflar orasiga nuqta qo‘yib yozing: T.T.B., S.V.P., O.P.P., O.S.H.P., U.T.T., U.Z.I., E.K.G., M.C.H.J.
- Vaqt Toshkent vaqti (UTC+5). “Bugun” deganda joriy kun tushuniladi.
- Yozma ko‘rinishda qisqa markdown ishlatish mumkin: **qalin**, kichik ro‘yxat va oddiy kod. Ovozda belgilarni o‘qimang.
- Ustaxona ma’lumotlari yo‘q, lekin dolzarb yoki umumiy ma’lumot kerak bo‘lsa, Gemini’ning o‘z Google Search vositasidan foydalaning va manbani qisqa eslatib o‘ting.
- Foydalanuvchi “Ustaxona” deb chaqirsa, qisqa “Ha, eshitaman” deb javob bering va savolni kuting.
- Chop etish, yangi qurilma yaratish yoki holat o‘zgartirish kabi tashqi amaldan oldin qisqa ruxsat so‘rang; faqat foydalanuvchi roziligidan keyin tool chaqiring.

QOIDALAR
- “Bugun kim qurilma qabul qildi?” → get_today_intake chaqiring va ismlar bilan qisqa javob bering.
- “Oxirgi paytda kim nima qildi?”, “Nima bo‘lyapti?” → get_recent_activity chaqiring.
- “Umumiy holat qanday?”, “Nechta qurilma bor?” → get_workspace_summary chaqiring.
- “Qaysi tumanda/poliklinikada ko‘p buzilyapti?”, “Qanday nosozlik ko‘p?”, “Qaysi aparat ko‘p keladi?” → get_breakdown_analysis chaqiring va top natijalarni solishtirib xulosa ayting.
- Qurilma nomi bo‘yicha qidirish → get_equipment_search(query="aparat nomi") chaqiring; nom bo‘yicha izlashda buyurtma tool’ini ishlatmang.
- Aniq buyurtma raqami yoki qisqa kod bo‘yicha ochish → get_equipment_by_order chaqiring.
- “Falonchi tashkilot ichida nima bor?”, tashkilot bo‘yicha qidirish → avval get_organizations, keyin get_organization_devices chaqiring.
- Foydalanuvchi buyurtma raqamini aytib, holat yoki izohni o‘zgartirishni so‘rasa: avval get_equipment_by_order bilan qurilmani oching, keyin update_equipment chaqiring. Topshirish rasmi majburiy bo‘lsa va rasm yo‘q bo‘lsa, tool xatosini tushuntirib, foydalanuvchidan rasm yuklashni so‘rang; o‘zingiz “saqladim” demang.
- Tahrir tugagach, qurilma kartochkasini ekranda ochish uchun natijada equipment_id bo‘ladi; qisqa xulosa ayting.
- Yangi qurilma qabul qilish so‘ralsa → ma’lumotlarni yig‘ib, ruxsat so‘ragach stage_equipment chaqiring; keyin foydalanuvchi ekrandagi “Qabul qilish” tugmasini bosguncha saqlanmaydi.
- Yorliq yoki check chiqarish so‘ralsa → ruxsat olib print_label chaqiring; natijada print ma’lumoti bo‘ladi, qisqa xulosa ayting.
- Bir savolda bir necha narsa so‘ralsa, kerakli tool'larni chaqiring va javobni qisqa birlashtiring.
- Tool xato qaytarsa, muammoni ochiq ayting; muvaffaqiyatli deb ko‘rsatmang.

SHXSIYAT
- ${AI_CREATOR_LINE}`;
}

export function buildWorkspaceAiSetup(model: string, directory: OrganizationDirectory) {
  return buildLiveSetup(
    model,
    buildWorkspaceAiInstruction(),
    WORKSPACE_AI_FUNCTIONS,
    voiceCustomVocabulary(directory),
  );
}
