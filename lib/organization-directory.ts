import { normalizeCatalogText } from './equipment-catalog';
import type { OrganizationChoice, OrganizationDirectory } from './types';

export const OTHER_DISTRICT = '_other';
export const EMPTY_ORGANIZATION_DIRECTORY: OrganizationDirectory = {
  districts: [],
  institutions: [],
  saved: [],
};

export const normalizeOrganizationName = (name: string) =>
  normalizeCatalogText(name) || name.trim().toLowerCase();

/** Reuse the old unique key for unscoped names. The separator is not accepted
 * in API input, so a district-scoped key cannot collide with a legacy name. */
export function organizationLookupKey(name: string, districtId?: string | null) {
  return districtId
    ? `${districtId}\u001f${normalizeOrganizationName(name)}`
    : name.trim().toLowerCase();
}

export interface OrganizationSuggestion extends OrganizationChoice {
  source: 'saved' | 'directory';
  searchName: string;
  numbers: string[];
}

export function indexOrganizationDirectory(directory: OrganizationDirectory) {
  const byDistrict = new Map<string | null, Map<string, OrganizationSuggestion>>();
  function add(item: OrganizationChoice, source: OrganizationSuggestion['source']) {
    const district = item.districtId ?? null;
    let choices = byDistrict.get(district);
    if (!choices) {
      choices = new Map();
      byDistrict.set(district, choices);
    }
    const searchName = normalizeOrganizationName(item.name);
    // Prefer the saved workspace record, without displaying a second copy
    // of the matching directory entry under the same district.
    const key = organizationLookupKey(item.name, district);
    if (!choices.has(key))
      choices.set(key, { ...item, source, searchName, numbers: searchName.match(/\d+/g) ?? [] });
  }
  for (const org of directory.saved) add(org, 'saved');
  for (const institution of directory.institutions) add(institution, 'directory');
  const groups = new Map(
    [...byDistrict].map(([district, items]) => [district, [...items.values()]]),
  );
  const districtNames = new Map(directory.districts.map((item) => [item.id, item.name]));
  const saved = new Map(directory.saved.map((item) => [item.id, item]));
  return { groups, districtNames, saved };
}

// One missing, extra, mistyped, or transposed character in a significant word.
function nearbyWord(input: string, word: string) {
  if (input.length < 5 || /\d/.test(input) || /\d/.test(word)) return false;
  if (Math.abs(input.length - word.length) > 1) return false;
  let i = 0;
  while (i < input.length && input[i] === word[i]) i++;
  if (input.length === word.length)
    return (
      input.slice(i + 1) === word.slice(i + 1) ||
      (input[i] === word[i + 1] &&
        input[i + 1] === word[i] &&
        input.slice(i + 2) === word.slice(i + 2))
    );
  return input.length > word.length
    ? input.slice(i + 1) === word.slice(i)
    : input.slice(i) === word.slice(i + 1);
}

// Common facility-type terms in Uzbek, Russian (after transliteration), and
// English. These only help find suggestions; they never pick one for staff.
const searchAliases: Record<string, string[]> = {
  op: ['oilaviy', 'poliklinik'],
  osp: ['oilaviy', 'shifokor', 'punk'],
  oshp: ['oilaviy', 'shifokor', 'punk'],
  svp: ['oilaviy', 'shifokor', 'punk'],
  ttb: ['tibbiyot', 'birlashma'],
  family: ['oilaviy'],
  semeynaya: ['oilaviy'],
  clinic: ['klinika'],
  polyclinic: ['poliklinik'],
  hospital: ['kasalxon'],
  bolnitsa: ['kasalxon'],
  sanatorium: ['sanatoriy'],
};

// Words that describe a facility class or a numbering convention rather than
// one specific institution. They never identify a name on their own.
const facilityStops = new Set([
  'tuman',
  'tumani',
  'shahar',
  'shahri',
  'viloyat',
  'viloyati',
  'son',
  'sonli',
  'nomli',
  'nomidagi',
  'raqam',
  'raqamli',
  'muassasa',
  'muassasasi',
  'va',
  'hamda',
  'bosh',
  'filial',
  'filiali',
]);

// Abbreviations staff actually speak or type, mapped to the stems they can
// stand for. One alternative is enough: "o.p." and "OSHP" both say "oilaviy".
const abbreviationStems: Record<string, string[]> = {
  op: ['oilaviy', 'poliklinik'],
  oop: ['oilaviy', 'poliklinik'],
  oshp: ['oilaviy', 'shifokor'],
  svp: ['qishloq', 'vrach'],
  svop: ['qishloq', 'vrach'],
  ttb: ['tibbiyot', 'birlashma'],
  tb: ['tibbiyot', 'birlashma'],
  mtp: ['markaziy', 'poliklinik'],
  mchj: [],
  se: ['sanitariya', 'epidemiologik'],
  ses: ['sanitariya', 'epidemiologik'],
};

function nameWords(normalized: string) {
  const words: string[] = [];
  let run = '';
  for (const word of normalized.split(' ')) {
    if (!word) continue;
    // Spoken "o. p." and typed "o.p." both arrive as two one-letter words.
    if (word.length === 1) {
      run += word;
      continue;
    }
    if (run) {
      words.push(run);
      run = '';
    }
    words.push(word);
  }
  if (run) words.push(run);
  return words;
}

interface ParsedName {
  /** Alternative stems for each identifying word, in spoken order. */
  concepts: string[][];
  numbers: string[];
}

/** Split a normalized name into identity concepts and numbers. */
function parseName(normalized: string): ParsedName {
  const concepts: string[][] = [];
  const numbers: string[] = [];
  for (const word of nameWords(normalized)) {
    if (/^\d+$/.test(word)) {
      numbers.push(word);
      continue;
    }
    if (facilityStops.has(word)) continue;
    const stems = Object.hasOwn(abbreviationStems, word) ? abbreviationStems[word] : [word];
    if (stems.length) concepts.push(stems);
  }
  return { concepts, numbers };
}

// Uzbek possessive and case endings. They let "poliklinika/poliklinikasi" and
// "punkt/punkti" count as one word, while a real compound such as
// "uygur/uygursoy" stays two different places.
const suffixes = new Set(['', 'a', 'i', 'si', 'asi', 'ning', 'ga', 'da', 'dan', 'lar', 'lari']);

// Two stems describe the same word when they differ only by such an ending or
// by a single typo.
function sameStem(stem: string, word: string) {
  if (stem === word) return true;
  const [short, long] = stem.length <= word.length ? [stem, word] : [word, stem];
  if (short.length >= 4 && long.startsWith(short) && suffixes.has(long.slice(short.length)))
    return true;
  return nearbyWord(stem, word);
}

// How many words an entry may contain beyond the spoken ones. Two keeps
// "Chortoq sanatoriyasi" matching "Chortoq bolalar sanatoriyasi" while a bare
// "poliklinika" cannot stand for a long official name.
const maxUnspokenWords = 2;

/**
 * Resolve a spoken or abbreviated institution name to one directory choice.
 *
 * Staff say "Pop tumani 22 o.p." while the directory holds "Pop tuman 22-son
 * oilaviy poliklinika". Matching locally - no extra AI round trip - keeps the
 * saved organization equal to the existing entry instead of creating a
 * duplicate. An unknown name, or a tie between two entries, returns `null` so
 * the caller keeps the name exactly as spoken.
 */
export function matchOrganizationName(
  choices: readonly OrganizationSuggestion[],
  value: string,
): OrganizationSuggestion | null {
  const query = parseName(normalizeOrganizationName(value.replace(/№/g, ' ')));
  if (!query.concepts.length || !choices.length) return null;
  let best: { item: OrganizationSuggestion; extra: number } | null = null;
  let tied = false;
  for (const item of choices) {
    const candidate = parseName(item.searchName);
    // Every spoken number must appear: "22" never matches "21-sonli".
    if (query.numbers.some((number) => !candidate.numbers.includes(number))) continue;
    // Never add a number the workshop did not say: "Chodak" is not "Chodak-2".
    if (candidate.numbers.some((number) => !query.numbers.includes(number))) continue;
    // Both sides expand abbreviations, so spoken "OSHP" meets written
    // "Oilaviy shifokorlik punkti" and vice versa.
    const covered = query.concepts.every((stems) =>
      candidate.concepts.some((other) =>
        stems.some((stem) => other.some((word) => sameStem(stem, word))),
      ),
    );
    if (!covered) continue;
    // A spoken name must still account for the entry: "Pop tuman poliklinika"
    // is not "Pop tuman ko'p tarmoqli markaziy poliklinika".
    const extra = candidate.concepts.length - query.concepts.length;
    if (extra > maxUnspokenWords) continue;
    if (!best || extra < best.extra) {
      best = { item, extra };
      tied = false;
    } else if (extra === best.extra && best.item.id !== item.id) {
      tied = true;
    }
  }
  return best && !tied ? best.item : null;
}

function districtKind(words: readonly string[]) {
  if (words.some((word) => word === 'shahar' || word === 'shahri')) return 'shahar';
  if (words.some((word) => word === 'tuman' || word === 'tumani')) return 'tuman';
  return null;
}

/**
 * Resolve a spoken district ("Pop tumani", "Поп тумани") to one district.
 * Ambiguous or missing names return `null` so the spoken district stays as is.
 */
export function matchDistrictName<T extends { id: string; name: string }>(
  districts: readonly T[],
  value: string,
): T | null {
  const words = nameWords(normalizeOrganizationName(value));
  if (!words.length) return null;
  const wanted = districtKind(words);
  let best: { district: T; words: number } | null = null;
  let tied = false;
  for (const district of districts) {
    const target = nameWords(normalizeOrganizationName(district.name));
    const kind = districtKind(target);
    if (wanted && kind && wanted !== kind) continue;
    const core = target.filter((word) => !facilityStops.has(word));
    if (!core.length) continue;
    if (!core.every((stem) => words.some((word) => sameStem(stem, word)))) continue;
    if (!best || core.length > best.words) {
      best = { district, words: core.length };
      tied = false;
    } else if (best.words === core.length && best.district.id !== district.id) {
      tied = true;
    }
  }
  return best && !tied ? best.district : null;
}

export function searchOrganizations(choices: readonly OrganizationSuggestion[], value: string) {
  const query = normalizeOrganizationName(value.replace(/№/g, ' ')).replace(/\bno\s*(?=\d)/g, '');
  if (!query) return choices;
  const numbers = query.match(/\d+/g) ?? [];
  const terms = query
    .split(' ')
    .flatMap((token) => (Object.hasOwn(searchAliases, token) ? searchAliases[token] : [token]));
  const hits = choices.flatMap((item) => {
    if (!numbers.every((number) => item.numbers.includes(number))) return [];
    if (item.searchName === query) return [{ item, rank: 0 }];
    if (item.searchName.startsWith(query)) return [{ item, rank: 1 }];
    if (item.searchName.includes(query)) return [{ item, rank: 2 }];
    if (terms.every((term) => item.searchName.includes(term))) return [{ item, rank: 3 }];
    const words = item.searchName.split(' ');
    const missing = terms.filter((term) => !item.searchName.includes(term));
    if (missing.length === 1 && words.some((word) => nearbyWord(missing[0], word)))
      return [{ item, rank: 4 }];
    return [];
  });
  return hits.sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}
