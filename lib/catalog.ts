import type { CatalogItem, CatalogKind, DeviceKind } from './types';
import { normalizeSearch } from './search-normalize';

/**
 * Workspace catalog rules shared by the API and the browser.
 *
 * The list is small and fully loaded with the bootstrap payload, so every
 * suggestion/completion is computed locally. This module only answers "what is
 * a valid entry?" and "which entries are duplicates?".
 */
export const MAX_CATALOG_NAME_LENGTH = 80;
export const MAX_CATALOG_BATCH = 20;
/** Safety cap for one workspace; a workshop will never be near it. */
export const MAX_CATALOG_ITEMS = 400;

/** The six built-in families that drive the device artwork. */
export const BUILT_IN_DEVICE_KINDS: { kind: DeviceKind; label: string }[] = [
  { kind: 'phone', label: 'kindPhone' },
  { kind: 'laptop', label: 'kindLaptop' },
  { kind: 'printer', label: 'kindPrinter' },
  { kind: 'monitor', label: 'kindMonitor' },
  { kind: 'appliance', label: 'kindAppliance' },
  { kind: 'other', label: 'kindOther' },
];

/** Trim, collapse whitespace and cap the length of a typed catalog entry. */
export function normalizeCatalogName(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CATALOG_NAME_LENGTH);
}

/**
 * Alphabet-insensitive identity of an entry: "ЭКГ кабели" and "EKG kabeli"
 * resolve to the same catalog row.
 */
export function catalogKey(kind: CatalogKind, name: string): string {
  return kind + ':' + normalizeSearch(name);
}

export interface CatalogEntryInput {
  kind: CatalogKind;
  name: string;
}

/**
 * Returns only the entries worth sending to the server: valid names, no
 * duplicates inside the batch, at most `MAX_CATALOG_BATCH`, and - when the
 * current catalog is passed - no entry that already exists there.
 */
export function newCatalogEntries(
  entries: readonly CatalogEntryInput[],
  current: readonly CatalogItem[] = [],
): CatalogEntryInput[] {
  const known = new Set(current.map((item) => catalogKey(item.kind, item.name)));
  const result: CatalogEntryInput[] = [];
  for (const entry of entries) {
    const name = normalizeCatalogName(entry.name);
    if (name.length < 2) continue;
    const key = catalogKey(entry.kind, name);
    if (known.has(key)) continue;
    known.add(key);
    result.push({ kind: entry.kind, name });
    if (result.length >= MAX_CATALOG_BATCH) break;
  }
  return result;
}

/** Merge a server list into a cached one without duplicating entries. */
export function mergeCatalog(current: readonly CatalogItem[], incoming: readonly CatalogItem[]) {
  const seen = new Map<string, CatalogItem>();
  for (const item of current) seen.set(catalogKey(item.kind, item.name), item);
  // The fresher (incoming) row wins, keeping its id and usage count.
  for (const item of incoming) seen.set(catalogKey(item.kind, item.name), item);
  return [...seen.values()];
}

/** Catalog entries of one kind, most used first. */
export function catalogOfKind(items: readonly CatalogItem[], kind: CatalogKind): CatalogItem[] {
  return items
    .filter((item) => item.kind === kind)
    .sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name));
}
