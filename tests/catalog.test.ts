import { describe, expect, it } from 'vitest';
import {
  MAX_CATALOG_BATCH,
  catalogKey,
  catalogOfKind,
  mergeCatalog,
  newCatalogEntries,
  normalizeCatalogName,
} from '@/lib/catalog';
import type { CatalogItem } from '@/lib/types';

const item = (
  id: string,
  kind: CatalogItem['kind'],
  name: string,
  usageCount = 1,
): CatalogItem => ({
  id,
  kind,
  name,
  usageCount,
});

describe('workspace catalog', () => {
  it('normalizes typed names and caps their length', () => {
    expect(normalizeCatalogName('  EKG   kabeli  ')).toBe('EKG kabeli');
    expect(normalizeCatalogName(null)).toBe('');
    expect(normalizeCatalogName('x'.repeat(200)).length).toBe(80);
  });

  it('treats Latin and Cyrillic spellings as the same entry', () => {
    expect(catalogKey('part', 'ЭКГ кабели')).toBe(catalogKey('part', 'EKG kabeli'));
    // The same name in another kind is a different entry.
    expect(catalogKey('part', 'Rentgen')).not.toBe(catalogKey('device', 'Rentgen'));
  });

  it('sends only new, valid, de-duplicated entries', () => {
    const current = [item('1', 'device', 'EKG apparati'), item('2', 'part', '220V kabel')];
    const fresh = newCatalogEntries(
      [
        { kind: 'part', name: 'EKG kabeli' },
        { kind: 'part', name: 'ЭКГ кабели' },
        { kind: 'device', name: 'EKG apparati' },
        { kind: 'part', name: ' ' },
        { kind: 'part', name: '220V kabel' },
        { kind: 'device', name: 'USI apparati' },
      ],
      current,
    );
    expect(fresh).toEqual([
      { kind: 'part', name: 'EKG kabeli' },
      { kind: 'device', name: 'USI apparati' },
    ]);
    expect(newCatalogEntries([])).toEqual([]);
    expect(
      newCatalogEntries(
        Array.from({ length: 50 }, (_, i) => ({ kind: 'part' as const, name: `Part ${i}` })),
      ),
    ).toHaveLength(MAX_CATALOG_BATCH);
  });

  it('merges a fresh server list without duplicating cached rows', () => {
    const cached = [item('local-1', 'part', 'EKG kabeli'), item('2', 'part', '220V kabel')];
    const merged = mergeCatalog(cached, [
      item('1', 'part', 'EKG kabeli', 3),
      item('3', 'device', 'USI apparati'),
    ]);
    expect(merged).toHaveLength(3);
    // The server row replaces the optimistic one, keeping its real id.
    expect(merged.find((entry) => entry.name === 'EKG kabeli')?.id).toBe('1');
    expect(merged.find((entry) => entry.name === 'EKG kabeli')?.usageCount).toBe(3);
  });

  it('orders one kind by usage, then alphabetically', () => {
    const list = [
      item('1', 'part', 'Beta', 1),
      item('2', 'device', 'Rentgen', 9),
      item('3', 'part', 'Alfa', 1),
      item('4', 'part', 'Ko‘p ishlatilgan', 4),
    ];
    expect(catalogOfKind(list, 'part').map((entry) => entry.name)).toEqual([
      'Ko‘p ishlatilgan',
      'Alfa',
      'Beta',
    ]);
    expect(catalogOfKind(list, 'device')).toHaveLength(1);
  });
});
