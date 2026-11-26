// Tayyor savol audiolari. AI ovoz generatsiya qilmaydi: foydalanuvchiga
// eshitiladigan har bir savol public/sounds dagi mos wav fayldan o'qiladi.
// Fayl nomlari maydon nomlari bilan bir xil — asosiy moslashtirish shu.
export const VOICE_SOUND_FILES = {
  activation: 'yangi_qruma_yoki_topshiramizmi.wav',
  orderNumber: 'order_raqamini ayting.wav',
  condition: 'qrulmaning_holatini_ayting.wav',
  repairNote: 'tamir_izohi.wav',
  returned: 'egasiga_topshirildimi.wav',
  handoverPhoto: 'unda_qurilmani_egasi_bilan_birga_bolgan_rasmini_yuklang.wav',
  name: 'qurilma_nomi.wav',
  phone: 'telefon_raqami.wav',
  serialNumber: 'seriya_raqami.wav',
  ownerName: 'egasining_ismi.wav',
  district: 'tuman_shahar.wav',
  organizationName: 'muassasa.wav',
  issue: 'nosozlik_tavsifi.wav',
  accessories: 'aksessuarlar.wav',
  devicePhoto: 'qrulmani_rasmi.wav',
  next: 'endi.wav',
  done: 'tayyor.wav',
  organizationMissing: 'muassasa_topilmadi.wav',
} as const;

export type VoiceSoundKey = keyof typeof VOICE_SOUND_FILES;

// Model ask_field da aytadigan kanonik nomlar (wav fayl nomi bilan bir xil).
export const VOICE_ASK_FIELDS = [
  'faollashtirish',
  'order_raqami',
  'holati',
  'tamir_izohi',
  'egasiga_topshirildimi',
  'topshirish_rasmi',
  'qurilma_nomi',
  'telefon_raqami',
  'seriya_raqami',
  'egasining_ismi',
  'tuman_shahar',
  'muassasa',
  'nosozlik_tavsifi',
  'aksessuarlar',
  'qurilma_rasmi',
] as const;

// Forma maydon nomlari va eski variantlar ham qabul qilinadi.
const FIELD_SOUND_ALIASES: Record<string, VoiceSoundKey> = {
  faollashtirish: 'activation',
  activation: 'activation',
  order_raqami: 'orderNumber',
  order_raqamini_ayting: 'orderNumber',
  orderNumber: 'orderNumber',
  holati: 'condition',
  qurilmaning_holati: 'condition',
  condition: 'condition',
  tamir_izohi: 'repairNote',
  repairNote: 'repairNote',
  egasiga_topshirildimi: 'returned',
  returned: 'returned',
  topshirish_rasmi: 'handoverPhoto',
  handoverPhoto: 'handoverPhoto',
  qurilma_nomi: 'name',
  apparat_nomi: 'name',
  name: 'name',
  telefon_raqami: 'phone',
  telefon: 'phone',
  phone: 'phone',
  seriya_raqami: 'serialNumber',
  serialNumber: 'serialNumber',
  egasining_ismi: 'ownerName',
  ownerName: 'ownerName',
  tuman_shahar: 'district',
  tuman: 'district',
  muassasa: 'organizationName',
  tashkilot: 'organizationName',
  organizationName: 'organizationName',
  nosozlik_tavsifi: 'issue',
  tavsifi: 'issue',
  issue: 'issue',
  aksessuarlar: 'accessories',
  accessories: 'accessories',
  qurilma_rasmi: 'devicePhoto',
  qrulmani_rasmi: 'devicePhoto',
  devicePhoto: 'devicePhoto',
};

export function soundKeyForField(field: string): VoiceSoundKey | null {
  return FIELD_SOUND_ALIASES[field.trim()] ?? null;
}

export function voiceSoundUrl(key: VoiceSoundKey) {
  // Fayl nomida bo'sh joy bor (order_raqamini ayting.wav) — URL ga kodlanadi.
  return `/sounds/${encodeURIComponent(VOICE_SOUND_FILES[key])}`;
}

// Bir maydondan keyingisiga o'tilganda savol oldiga "endi" qo'shib o'qiladi.
export function promptSoundKeys(key: VoiceSoundKey, withNext: boolean): VoiceSoundKey[] {
  return withNext && key !== 'next' ? ['next', key] : [key];
}

// Audio o'qilmasa yoki eshitilmasa, savol matni ekranda ko'rsatiladi.
export const VOICE_SOUND_LABELS: Record<VoiceSoundKey, string> = {
  activation: 'Yangi qurilma qabul qilyapmizmi yoki apparatni egasiga topshiramizmi?',
  orderNumber: 'Order raqamini ayting.',
  condition: 'Qurilmaning holatini ayting.',
  repairNote: 'Ta’mir izohini ayting.',
  returned: 'Egasiga topshirildimi?',
  handoverPhoto: 'Unda qurilmani egasi bilan birga bo‘lgan rasmini yuklang.',
  name: 'Qurilma nomini ayting.',
  phone: 'Telefon raqamini ayting.',
  serialNumber: 'Seriya raqamini ayting.',
  ownerName: 'Egasining ismini ayting.',
  district: 'Tuman yoki shaharni ayting.',
  organizationName: 'Muassasani ayting.',
  issue: 'Nosozlik tavsifini ayting.',
  accessories: 'Aksessuarlarni ayting.',
  devicePhoto: 'Qurilma rasmini yuklang.',
  next: 'Endi',
  done: 'Tayyor.',
  organizationMissing: 'Muassasa topilmadi.',
};
