import { describe, expect, it } from 'vitest';
import {
  MAX_SPARE_PART_BATCH,
  mergeSpareParts,
  newSpareParts,
  normalizeSparePartName,
  sortSpareParts,
  sparePartKey,
} from '@/lib/spare-parts';
import type { SparePart } from '@/lib/types';

const part = (id: string, name: string, usageCount = 1): SparePart => ({ id, name, usageCount });

describe('workspace spare parts', () => {
  it('normalizes typed names and caps their length', () => {
    expect(normalizeSparePartName('  EKG   kabeli  ')).toBe('EKG kabeli');
    expect(normalizeSparePartName(null)).toBe('');
    expect(normalizeSparePartName('x'.repeat(200)).length).toBe(80);
  });

  it('treats Latin and Cyrillic spellings as the same part', () => {
    expect(sparePartKey('ЭКГ кабели')).toBe(sparePartKey('EKG kabeli'));
    expect(sparePartKey('EKG kabeli')).not.toBe(sparePartKey('220V kabel'));
  });

  it('sends only new, valid, de-duplicated names', () => {
    const current = [part('1', '220V kabel')];
    const fresh = newSpareParts(
      ['EKG kabeli', 'ЭКГ кабели', '220V kabel', ' ', 'USI datchigi'],
      current,
    );
    expect(fresh).toEqual(['EKG kabeli', 'USI datchigi']);
    expect(newSpareParts([])).toEqual([]);
    expect(newSpareParts(Array.from({ length: 50 }, (_, i) => `Part ${i}`))).toHaveLength(
      MAX_SPARE_PART_BATCH,
    );
  });

  it('merges a fresh server list without duplicating cached rows', () => {
    const cached = [part('local:ekg-kabeli', 'EKG kabeli'), part('2', '220V kabel')];
    const merged = mergeSpareParts(cached, [part('1', 'EKG kabeli', 3), part('3', 'Kartridj')]);
    expect(merged).toHaveLength(3);
    // The server row replaces the optimistic one, keeping its real id.
    expect(merged.find((entry) => entry.name === 'EKG kabeli')?.id).toBe('1');
    expect(merged.find((entry) => entry.name === 'EKG kabeli')?.usageCount).toBe(3);
  });

  it('orders the list by usage, then alphabetically', () => {
    const list = [part('1', 'Beta'), part('2', 'Alfa'), part('3', 'Ko‘p ishlatilgan', 4)];
    expect(sortSpareParts(list).map((entry) => entry.name)).toEqual([
      'Ko‘p ishlatilgan',
      'Alfa',
      'Beta',
    ]);
  });
});
