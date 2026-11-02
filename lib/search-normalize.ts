/**
 * Cyrillic ↔ Latin tolerant search normalization.
 *
 * Workshop staff type device names and accessories in either alphabet
 * ("ЭКГ аппарати" or "EKG apparati"). Every searchable value is normalized
 * through this module before it is compared, so the alphabet the author used
 * never changes whether a suggestion or a device is found.
 *
 * Keep this file framework-free: it is imported by the Worker repositories and
 * by client components alike.
 */

/** Uzbek Cyrillic → Latin. Values are already lowercase. */
const CYRILLIC: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  ғ: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'j',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  қ: 'q',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ў: 'u',
  ф: 'f',
  х: 'x',
  ҳ: 'h',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  ъ: '',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  // Russian letters that occur in imported device names.
  ы: 'i',
  і: 'i',
  ї: 'i',
  є: 'e',
  ң: 'n',
  ө: 'o',
  ү: 'u',
  һ: 'h',
};

/**
 * Normalize a value for tolerant matching: lowercase, Cyrillic → Latin,
 * punctuation (including the Uzbek okina in all its Unicode spellings) is
 * dropped, and whitespace is collapsed. The result is stable across both
 * alphabets, so it can also be stored in the D1 `search_text` column.
 */
export function normalizeSearch(input: string | null | undefined): string {
  if (!input) return '';
  let result = '';
  for (const char of input.toLowerCase()) result += CYRILLIC[char] ?? char;
  return result
    .replace(/[‘’'ʻʼ`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** True when `query` occurs in `haystack` in either alphabet. */
export function searchMatches(haystack: string | null | undefined, query: string): boolean {
  const needle = normalizeSearch(query);
  if (!needle) return true;
  return normalizeSearch(haystack).includes(needle);
}

/** Filter a list of strings locally (no server round-trip) by a query. */
export function filterLocal<T>(
  items: readonly T[],
  query: string,
  value: (item: T) => string,
): T[] {
  const needle = normalizeSearch(query);
  if (!needle) return [...items];
  return items.filter((item) => normalizeSearch(value(item)).includes(needle));
}
