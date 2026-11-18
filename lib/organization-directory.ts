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
