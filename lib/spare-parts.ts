import type { SparePart } from './types';
import { normalizeSearch } from './search-normalize';

/**
 * Spare parts the workshop has typed itself.
 *
 * The intake form already ships a built-in suggestion table (`lib/accessories`):
 * typing "EKG" offers `220V kabel`, `EKG kabeli`, ... This module is the second
 * half of that list - parts the staff typed earlier in this workspace. They are
 * stored once on the server, delivered with the bootstrap payload and kept in
 * memory, so the suggestions stay local and instant.
 */
export const MAX_SPARE_PART_NAME = 80;
export const MAX_SPARE_PART_BATCH = 20;
/** Safety cap for one workspace; a workshop will never be near it. */
export const MAX_SPARE_PARTS = 400;

/** Trim, collapse whitespace and cap the length of a typed part name. */
export function normalizeSparePartName(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SPARE_PART_NAME);
}

/**
 * Alphabet-insensitive identity of a part: "ЭКГ кабели" and "EKG kabeli"
 * resolve to the same saved row.
 */
export function sparePartKey(name: string): string {
  return normalizeSearch(name);
}

/**
 * The names worth sending to the server: valid, de-duplicated, at most
 * `MAX_SPARE_PART_BATCH`, and - when the cached list is passed - only the ones
 * it does not already know. A normal save therefore sends nothing extra.
 */
export function newSpareParts(
  names: readonly string[],
  current: readonly SparePart[] = [],
): string[] {
  const known = new Set(current.map((part) => sparePartKey(part.name)));
  const result: string[] = [];
  for (const raw of names) {
    const name = normalizeSparePartName(raw);
    if (name.length < 2) continue;
    const key = sparePartKey(name);
    if (known.has(key)) continue;
    known.add(key);
    result.push(name);
    if (result.length >= MAX_SPARE_PART_BATCH) break;
  }
  return result;
}

/** Merge a server list into a cached one without duplicating entries. */
export function mergeSpareParts(current: readonly SparePart[], incoming: readonly SparePart[]) {
  const seen = new Map<string, SparePart>();
  for (const part of current) seen.set(sparePartKey(part.name), part);
  // The fresher (incoming) row wins, keeping its real id and usage count.
  for (const part of incoming) seen.set(sparePartKey(part.name), part);
  return [...seen.values()];
}

/** Most used first, then alphabetically - the order shown in the form. */
export function sortSpareParts(parts: readonly SparePart[]): SparePart[] {
  return [...parts].sort(
    (a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name, 'uz'),
  );
}
