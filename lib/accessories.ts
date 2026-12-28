import { normalizeSearch } from './search-normalize';

/**
 * Accessories that are delivered with a device and must come back with it.
 *
 * Suggestions are keyed by device name so the field adapts to what the
 * administrator is registering. Matching is alphabet-tolerant (see
 * `normalizeSearch`), so "ЭКГ" and "EKG" produce the same list. The technician
 * is never limited to these entries: any custom accessory can be typed in.
 */
export const DEFAULT_ACCESSORY = '220V kabel';
export const MAX_ACCESSORIES = 20;
export const MAX_ACCESSORY_LENGTH = 80;

interface AccessoryRule {
  /** Normalized fragments that identify the device family. */
  keywords: string[];
  items: string[];
}

const RULES: AccessoryRule[] = [
  {
    keywords: ['ekg', 'ecg', 'kardiograf', 'elektrokardiograf', 'кардиограф', 'электрокардиограф'],
    items: ['EKG kabeli', 'EKG qog‘ozi', 'Elektrodlar', 'Sensor klipsi', DEFAULT_ACCESSORY],
  },
  {
    keywords: ['uzi', 'usi', 'ultratovush', 'ultrazvuk', 'sonograf', 'узи', 'ултратовуш'],
    items: ['USI datchigi', 'Datchik kabeli', 'Ultrafon gel', DEFAULT_ACCESSORY],
  },
  {
    keywords: [
      'print',
      'принтер',
      'pechat',
      'mfu',
      'мфу',
      'skaner',
      'сканер',
      'ecotank',
      'laserjet',
      'imagerunner',
      'pantum',
      'xerox',
      'kyocera',
      'epson',
    ],
    items: ['USB kabel', 'Qog‘oz lagan', 'Kartridj', 'Toner', DEFAULT_ACCESSORY],
  },
  {
    keywords: [
      'noutbuk',
      'laptop',
      'kompyuter',
      'computer',
      'ноутбук',
      'компьютер',
      'netbuk',
      'macbook',
      'probook',
      'thinkpad',
      'ideapad',
      'vivobook',
      'ultrabook',
      'lenovo',
      'asus',
      'dell',
    ],
    items: ['Quvvat adapteri', 'Sichqoncha', 'USB kabel', DEFAULT_ACCESSORY],
  },
  {
    keywords: [
      'monitor',
      'монитор',
      'televizor',
      'телевизор',
      'display',
      'displey',
      'ultrasharp',
      '32ah',
      'tv',
    ],
    items: ['HDMI kabel', 'VGA kabel', 'Pult', DEFAULT_ACCESSORY],
  },
  {
    keywords: [
      'konditsioner',
      'кондиционер',
      'split',
      'sovutgich',
      'holodilnik',
      'холодильник',
      'bosch',
      'serie',
      'dyson',
    ],
    items: ['Pult', 'Drenaj shlangi', DEFAULT_ACCESSORY],
  },
  {
    keywords: [
      'telefon',
      'phone',
      'smartfon',
      'смартфон',
      'телефон',
      'planshet',
      'планшет',
      'iphone',
      'samsung',
      'galaxy',
      'redmi',
      'xiaomi',
      'poco',
      'ipad',
    ],
    items: ['Quvvat adapteri', 'USB kabel', 'G‘ilof'],
  },
  {
    keywords: ['rentgen', 'x-ray', 'рентген', 'flyuorograf'],
    items: ['Rentgen plyonkasi', 'Himoya fartugi', DEFAULT_ACCESSORY],
  },
  {
    keywords: ['laborator', 'лаборатор', 'sentrifuga', 'центрифуга', 'analizator', 'анализатор'],
    items: ['Rotar', 'Probirka', 'Reagent', DEFAULT_ACCESSORY],
  },
  {
    keywords: ['kofe', 'кофе', 'choynak', 'чайник', 'mikroto‘lqin', 'микроволнов'],
    items: [DEFAULT_ACCESSORY, 'Filtr', 'Idish'],
  },
];

/** De-duplicate case/apostrophe/alphabet-insensitively, keeping first spelling. */
export function normalizeAccessoryList(values: readonly string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values ?? []) {
    const value = String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_ACCESSORY_LENGTH);
    if (!value) continue;
    const key = normalizeSearch(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(value);
    if (result.length >= MAX_ACCESSORIES) break;
  }
  return result;
}

/**
 * The device and accessory words the on-device recognizer should expect.
 *
 * tinyasr's `session_set_context` biases decoding towards a bag of words, and
 * the words a technician says here are exactly the ones plain Uzbek speech
 * models get wrong: `EKG`, `elektrokardiograf`, `ЭКГ`, `USI datchigi`,
 * `Ultrafon gel`, `kartridj`. Both scripts are listed because the technician
 * may dictate in either. Kept short on purpose — a long list dilutes the bias.
 */
export function voiceBiasVocabulary(): string {
  const words = new Set<string>([DEFAULT_ACCESSORY]);
  for (const rule of RULES) {
    for (const keyword of rule.keywords) words.add(keyword);
    for (const item of rule.items) words.add(item);
  }
  return [...words].join(', ');
}

/**
 * Accessory suggestions for a device name, in display order. `220V kabel` is
 * always offered first (requirement: every device has at least this option).
 */
export function accessorySuggestions(
  deviceName: string,
  history: readonly string[] = [],
): string[] {
  const normalized = normalizeSearch(deviceName);
  const items: string[] = [DEFAULT_ACCESSORY];
  for (const rule of RULES) {
    if (!rule.keywords.some((keyword) => normalized.includes(normalizeSearch(keyword)))) continue;
    items.push(...rule.items);
  }
  // Accessories previously used on a similarly named device are useful too.
  items.push(...history);
  return normalizeAccessoryList(items);
}
