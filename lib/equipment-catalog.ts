import { normalizeSearch } from './search-normalize';
import type { EquipmentReference } from './types';

const MATCH_SCORE = 0.82;
const MATCH_MARGIN = 0.06;
const MAX_NAME_LENGTH = 160;
const GENERIC = new Set([
  'aparat',
  'aparati',
  'apparat',
  'apparati',
  'apparatlari',
  'apparatus',
  'device',
  'devices',
  'machine',
  'machines',
  'qurilma',
  'qurilmasi',
  'ustroystvo',
]);

export function normalizeCatalogText(value: string) {
  return normalizeSearch(
    value
      .normalize('NFKC')
      // Latin o‘ is reduced to o by normalizeSearch; align Uzbek ў with it.
      .replace(/[ўЎ]/g, 'o')
      .replace(/ı/g, 'i')
      .replace(/\p{Script=Latin}/gu, (letter) => letter.normalize('NFD').replace(/\p{M}/gu, '')),
  );
}

const compact = (value: string) => value.replace(/ /g, '');

function soundKey(value: string) {
  // Common alternate spellings of transliterated or English medical terms.
  return value
    .replace(/ph/g, 'f')
    .replace(/kh/g, 'x')
    .replace(/ck|qu/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c(?!h)/g, 'k')
    .replace(/(.)\1+/g, '$1');
}

function variant(key: string) {
  const words = key.split(' ');
  const significant = words.filter((word) => !GENERIC.has(word));
  const tokens = (significant.length ? significant : words).sort();
  const core = tokens.join('');
  const pairs = new Set<string>();
  for (let i = 0; i < core.length - 1; i++) pairs.add(core.slice(i, i + 2));
  return {
    tokens,
    tokenKey: tokens.join(' '),
    core,
    full: words.sort().join(''),
    pairs,
    sound: soundKey(core),
    numbers: (key.match(/\d+/g) ?? []).sort().join(','),
  };
}

type Variant = ReturnType<typeof variant>;

/** Optimal string alignment distance: includes adjacent transpositions. */
function editSimilarity(a: string, b: string) {
  let older = new Uint16Array(b.length + 1);
  let previous = Uint16Array.from({ length: b.length + 1 }, (_, i) => i);
  let current = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + Number(a[i - 1] !== b[j - 1]),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        current[j] = Math.min(current[j], older[j - 2] + 1);
    }
    const spare = older;
    older = previous;
    previous = current;
    current = spare;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

function similarity(query: Variant, alias: Variant) {
  if (query.tokenKey === alias.tokenKey) return 0.96;
  let score = 0;
  const sameNumbers = query.numbers === alias.numbers;
  if (sameNumbers && query.core.length >= 4 && query.sound === alias.sound) score = 0.9;
  const sharedWords = query.tokens.filter((word) => alias.tokens.includes(word)).length;
  if (sharedWords)
    score = Math.max(
      score,
      0.48 + (0.6 * sharedWords) / (query.tokens.length + alias.tokens.length),
    );
  if (
    query.tokens.some((a) => a.length >= 2 && alias.tokens.some((b) => b.startsWith(a))) &&
    (alias.core.includes(query.core) || query.core.includes(alias.core))
  ) {
    // A prefix/subset is useful in autocomplete but not enough to confirm a
    // specific subtype (e.g. "sterilizer" versus "Dry Heat Sterilizer").
    score = Math.max(
      score,
      0.38 +
        (0.42 * Math.min(query.core.length, alias.core.length)) /
          Math.max(query.core.length, alias.core.length),
    );
  }
  if (
    score < 0.9 &&
    Math.min(query.core.length, alias.core.length) >=
      0.5 * Math.max(query.core.length, alias.core.length)
  ) {
    const minimumPairs = Math.max(1, Math.floor(Math.min(query.pairs.size, alias.pairs.size) / 4));
    let common = 0;
    for (const pair of query.pairs) {
      if (alias.pairs.has(pair) && ++common >= minimumPairs) {
        score = Math.max(score, editSimilarity(query.core, alias.core));
        break;
      }
    }
  }
  // Compare full spellings as well when a typo looks like a generic suffix
  // ("X-Ray machin"). Don't let common suffixes resolve a different device.
  if (
    sameNumbers &&
    score < MATCH_SCORE &&
    sharedWords >= 1 &&
    (query.full.length !== query.core.length || alias.full.length !== alias.core.length) &&
    Math.abs(query.full.length - alias.full.length) <= 2
  )
    score = Math.max(score, editSimilarity(query.full, alias.full) - 0.03);
  // A different model number is a suggestion, not a confirmed match.
  return sameNumbers ? Math.min(score, 0.95) : Math.min(score, 0.76);
}

export interface EquipmentCandidate {
  reference: EquipmentReference;
  score: number;
}

export type NameMatchKind = 'matched' | 'ambiguous' | 'unmatched' | 'missing-name';
export interface EquipmentNameMatch {
  kind: NameMatchKind;
  candidates: EquipmentCandidate[];
}

/** One immutable in-memory index, shared by CSV analysis and intake suggestions. */
export function createEquipmentCatalog(references: readonly EquipmentReference[]) {
  const exact = new Map<string, EquipmentReference[]>();
  const indexed = references.map((reference) => {
    const labels = [reference.nameUz, reference.nameRu, reference.nameEn, ...reference.aliases];
    const keys = new Set<string>();
    for (const label of labels) {
      keys.add(normalizeCatalogText(label));
      for (const [, abbreviation] of label.matchAll(/\(([\p{Lu}\d-]{2,8})\)/gu))
        keys.add(normalizeCatalogText(abbreviation));
    }
    keys.delete('');
    for (const key of new Set([...keys].map(compact))) {
      const group = exact.get(key) ?? [];
      group.push(reference);
      exact.set(key, group);
    }
    return { reference, variants: [...keys].map(variant) };
  });
  const compareId = (a: EquipmentCandidate, b: EquipmentCandidate) =>
    a.reference.id.localeCompare(b.reference.id);

  function rank(normalized: string, limit: number): EquipmentCandidate[] {
    if (normalized.length < 2 || normalized.length > MAX_NAME_LENGTH) return [];
    const hits = exact.get(compact(normalized));
    if (hits) return hits.map((reference) => ({ reference, score: 1 })).sort(compareId);
    const query = variant(normalized);
    const hitsByScore = indexed.map(({ reference, variants }) => ({
      reference,
      score: Math.max(0, ...variants.map((alias) => similarity(query, alias))),
    }));
    return hitsByScore
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || compareId(a, b))
      .slice(0, limit);
  }

  return {
    size: references.length,
    suggest(name: string, limit = 6) {
      return rank(normalizeCatalogText(name), limit)
        .filter(({ score }) => score >= 0.45)
        .slice(0, limit);
    },
    resolve(
      names: readonly string[],
      cache = new Map<string, EquipmentCandidate[]>(),
    ): EquipmentNameMatch {
      const keys = [...new Set(names.map(normalizeCatalogText).filter(Boolean))];
      if (!keys.length) return { kind: 'missing-name', candidates: [] };
      const rankings = keys.map((key) => {
        let found = cache.get(key);
        if (!found) {
          found = rank(key, 3);
          cache.set(key, found);
        }
        return found;
      });
      const evidence = new Map<
        string,
        EquipmentCandidate & { exactCount: number; total: number }
      >();
      for (const list of rankings) {
        for (const candidate of list) {
          const id = candidate.reference.id;
          const prior = evidence.get(id);
          evidence.set(id, {
            reference: candidate.reference,
            score: Math.max(prior?.score ?? 0, candidate.score),
            exactCount: (prior?.exactCount ?? 0) + Number(candidate.score === 1),
            total: (prior?.total ?? 0) + candidate.score,
          });
        }
      }
      const ordered = [...evidence.values()].sort(
        (a, b) =>
          b.exactCount - a.exactCount || b.total - a.total || b.score - a.score || compareId(a, b),
      );
      const candidates = ordered.slice(0, 3).map(({ reference, score }) => ({ reference, score }));
      const [best, runnerUp] = ordered;
      if (!best) return { kind: 'unmatched', candidates };
      const conflictingName = rankings.some(
        ([first, ...others]) =>
          first?.score >= MATCH_SCORE &&
          first.reference.id !== best.reference.id &&
          first.score -
            (others.find((candidate) => candidate.reference.id === best.reference.id)?.score ??
              0) >=
            MATCH_MARGIN,
      );
      const closeCall =
        runnerUp &&
        best.exactCount === runnerUp.exactCount &&
        runnerUp.score >= MATCH_SCORE - MATCH_MARGIN &&
        best.total - runnerUp.total < MATCH_MARGIN;
      const kind =
        conflictingName || closeCall
          ? 'ambiguous'
          : best.score >= MATCH_SCORE
            ? 'matched'
            : 'unmatched';
      return { kind, candidates };
    },
  };
}

export type EquipmentCatalog = ReturnType<typeof createEquipmentCatalog>;

const indexes = new WeakMap<readonly EquipmentReference[], EquipmentCatalog>();
export function equipmentCatalogIndex(references: readonly EquipmentReference[]) {
  let index = indexes.get(references);
  if (!index) {
    index = createEquipmentCatalog(references);
    indexes.set(references, index);
  }
  return index;
}
