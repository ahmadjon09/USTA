import { toCyrillic } from '@/lib/i18n';
import type { EquipmentStatus, Locale } from '@/lib/types';

export const strings = {
  feed: 'Servis lentasi',
  topics: 'Tumanlar',
  topicFeed: 'Tumanlar lentasi',
  districtsRegion: 'Namangan viloyati',
  organizations: 'Tashkilotlar',
  equipment: 'Qurilmalar',
  records: 'Buyurtmalar',
  overview: 'So‘nggi buyurtmalar',
  rootDescription: 'Hududlar bo‘yicha servis jarayonlari',
  threadDescription: 'Tashkilotning servis lentasi',
  districtDescription: 'Tashkilotni tanlang',
  regionCount: 'hudud',
  organizationCount: 'tashkilot',
  deviceCount: 'qurilma',
  all: 'Barchasi',
  unread: 'O‘qilmagan',
  read: 'O‘qildi',
  newMessages: 'Yangi xabarlar',
  searchDistricts: 'Tumanlarni qidirish',
  districtDevices: 'Tumandagi barcha qurilmalar',
  searchOrganizations: 'Tashkilotlarni qidirish',
  searchDevices: 'Qurilma yoki buyurtma raqami',
  search: 'Qidirish',
  clear: 'Qidiruvni tozalash',
  online: 'Onlayn',
  offline: 'Oflayn',
  cachedData: 'Aloqa uzildi. Saqlangan ma’lumotlar ko‘rsatilmoqda.',
  previous: 'Orqaga',
  close: 'Yopish',
  refresh: 'Yangilash',
  retry: 'Qayta urinish',
  workspaceHome: 'Asosiy ilova',
  install: 'Ilovani o‘rnatish',
  logout: 'Seansdan chiqish',
  admin: 'Administrator',
  worker: 'Xodim',
  installHint: 'Brauzer menyusidan «Ilovani o‘rnatish» yoki «Bosh ekranga qo‘shish»ni tanlang.',
  drawerLoadError: 'Tafsilotlar yuklanmadi. Ilovani yangilab ko‘ring.',
  offlineStart: 'Lentani ochish uchun internetga ulaning.',
  loading: 'Yuklanmoqda…',
  noMatches: 'Qidiruvga mos natija topilmadi',
  noUnread: 'Barcha yozuvlar o‘qilgan',
  emptyArea: 'Bu hududda buyurtmalar yo‘q',
  emptyThread: 'Bu lentada buyurtmalar yo‘q',
  emptyFeed: 'Hali qurilmalar qabul qilinmagan',
  emptyHint: 'Qurilma qabul qilingach, buyurtma lentada ko‘rinadi.',
  chooseOrganization: 'Tashkilot lentasini oching',
  pickHint: 'Qurilmalar va ta’mir tafsilotlarini ko‘rish uchun ro‘yxatdan tashkilotni tanlang.',
  searchResults: 'natija',
  nextPhoto: 'Keyingi rasm',
  previousPhoto: 'Avvalgi rasm',
  photoViewer: 'Rasmni ko‘rish',
  viewPhoto: 'Rasmni ochish',
  zoomIn: 'Kattalashtirish',
  zoomOut: 'Kichraytirish',
  fitPhoto: 'Ekranga moslash',
  photoLoadError: 'Rasmni yuklab bo‘lmadi.',
  markAllRead: 'Barchasini o‘qish',
  markingRead: 'Belgilanmoqda…',
  markedRead: 'Buyurtmalar o‘qilgan deb belgilandi.',
  noArea: 'Hudud ko‘rsatilmagan',
  noOrganization: 'Tashkilot ko‘rsatilmagan',
  earlier: 'Avvalgi buyurtmalar',
  moreGroups: 'Yana tashkilotlar',
  toLatest: 'So‘nggi buyurtmaga o‘tish',
  today: 'Bugun',
  yesterday: 'Kecha',
  details: 'Tafsilotlar',
  record: 'Buyurtma',
  fault: 'Nosozlik',
  faultDescription: 'Nosozlik tavsifi',
  noFault: 'Nosozlik tavsifi kiritilmagan.',
  repair: 'Ta’mir izohi',
  noRepair: 'Ta’mir izohi kiritilmagan.',
  noPhoto: 'Qurilma rasmi yo‘q',
  referencePhoto: 'Namuna rasmi',
  newIntake: 'Qurilma qabul qilish',
  received: 'Qabul qilindi',
  acceptedAt: 'Qabul sanasi',
  handedAt: 'Topshirildi',
  repairedAt: 'Ta’mirlandi',
  unrepairedAt: 'Ta’mirlanmadi',
  created: 'Qurilma qabul qilindi',
  statusChanged: 'Holat o‘zgardi',
  updated: 'Ma’lumotlar yangilandi',
  deviceInfo: 'Qurilma ma’lumotlari',
  serviceHistory: 'Ta’mirlash tarixi',
  timeline: 'Buyurtma bosqichlari',
  recentHistory: 'So‘nggi 24 soatdagi o‘zgarishlar',
  noHistory: 'So‘nggi 24 soatda o‘zgarish bo‘lmagan.',
  customer: 'Mijoz',
  telephone: 'Telefon raqami',
  serial: 'Seriya raqami',
  acceptedBy: 'Qabul qilgan xodim',
  accessories: 'Aksessuarlar',
  breakdownAt: 'Nosozlik sanasi',
  status: 'Holat',
  statusFilter: 'Qurilma holati',
  contract: 'Shartnoma',
  contractIssued: 'Shartnoma berildi',
  contractPending: 'Shartnoma berilmagan',
  contractDate: 'Shartnoma berilgan sana',
  contractNote: 'Shartnoma izohi',
  saveContract: 'Shartnomani saqlash',
  contractSaved: 'Shartnoma ma’lumotlari saqlandi',
  update: 'Holat va ta’mir izohi',
  notePlaceholder: 'Masalan, EKG kabeli almashtirildi, signal tekshirildi.',
  save: 'O‘zgarishlarni saqlash',
  saved: 'O‘zgarishlar saqlandi',
  saving: 'Saqlanmoqda…',
  handoverPhoto: 'Topshirish rasmi',
  photoRequired: 'Topshirish uchun tasdiqlovchi rasm kerak.',
  photoHint: 'JPEG, PNG, WebP yoki HEIC · 20 MB gacha',
  photoInvalid: 'Rasm 20 MB dan oshmasin.',
  currentVersion: 'Yangilangan ma’lumotni yuklash',
  discard: 'Saqlanmagan o‘zgarishlar bekor qilinadi.',
  repairing: 'Ta’mirlanmoqda',
  ready: 'Tayyor',
  unrepaired: 'Tuzatilmadi',
  returned: 'Topshirildi',
  inRepair: 'ta’mirda',
  devicesInService: 'Servisdagi qurilmalar',
  demo: 'Namuna ma’lumotlari',
  chooseDistrict: 'Hududni tanlang',
  districtDetails: 'Hudud sahifasi',
  notFound: 'Yozuv topilmadi',
} as const satisfies Record<EquipmentStatus | string, string>;

const stringsRu: Record<string, string> = {
  feed: 'Лента сервиса',
  topics: 'Районы',
  topicFeed: 'Лента районов',
  districtsRegion: 'Наманганская область',
  organizations: 'Организации',
  equipment: 'Оборудование',
  records: 'Заказы',
  overview: 'Последние заказы',
  rootDescription: 'Сервисные процессы по районам',
  threadDescription: 'Лента сервиса организации',
  districtDescription: 'Выберите организацию',
  regionCount: 'районов',
  organizationCount: 'организаций',
  deviceCount: 'ед.',
  all: 'Все',
  unread: 'Непрочитанные',
  notFound: 'Запись не найдена',
};

export type CopyKey = keyof typeof strings;
export type Copy = (key: CopyKey) => string;
export const makeCopy =
  (locale: Locale): Copy =>
  (key) => {
    if (locale === 'ru') return stringsRu[key] ?? strings[key];
    return locale === 'cyrl' ? toCyrillic(strings[key]) : strings[key];
  };
export const districtLabel = (name: string, locale: Locale) =>
  locale === 'cyrl' ? toCyrillic(name) : name;

const months = [
  'yanvar',
  'fevral',
  'mart',
  'aprel',
  'may',
  'iyun',
  'iyul',
  'avgust',
  'sentabr',
  'oktabr',
  'noyabr',
  'dekabr',
];
// Explicit Uzbek dates are consistent even on low-memory browsers without
// Uzbek ICU data. Operations use the service centre’s UTC+5 calendar.
const inTashkent = (value: string | number) => new Date(new Date(value).getTime() + 18_000_000);
export const dayKey = (value: string | number) => inTashkent(value).toISOString().slice(0, 10);
export const shortTime = (value: string) => inTashkent(value).toISOString().slice(11, 16);
export const displayDate = (value: string, locale: Locale = 'latn', showYear = true) => {
  const date = inTashkent(value);
  const label = `${date.getUTCDate()}-${months[date.getUTCMonth()]}${showYear ? `, ${date.getUTCFullYear()}` : ''}`;
  return districtLabel(label, locale);
};
export function dayLabel(value: string, t: Copy, locale: Locale) {
  const when = dayKey(value);
  if (when === dayKey(Date.now())) return t('today');
  if (when === dayKey(Date.now() - 86_400_000)) return t('yesterday');
  return displayDate(value, locale, false);
}
