import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ACCESSORY,
  MAX_ACCESSORIES,
  accessorySuggestions,
  normalizeAccessoryList,
} from '@/lib/accessories';
import { filterLocal, normalizeSearch, searchMatches } from '@/lib/search-normalize';
import { exportDateRange, isIsoDate, tashkentDay } from '@/lib/date-range';
import { equipmentSchema } from '@/lib/validation';
import { inferKind } from '@/lib/utils';

describe('Cyrillic/Latin tolerant search normalization', () => {
  it('normalizes both alphabets to the same Latin form', () => {
    expect(normalizeSearch('ЭКГ аппарати')).toBe('ekg apparati');
    expect(normalizeSearch('EKG apparati')).toBe('ekg apparati');
    expect(normalizeSearch('Принтер')).toBe('printer');
    expect(normalizeSearch('Қурилма')).toBe('qurilma');
    expect(normalizeSearch('G‘ilof')).toBe('gilof');
  });

  it('matches a Latin query against Cyrillic text and vice versa', () => {
    expect(searchMatches('EKG apparati', 'ЭКГ')).toBe(true);
    expect(searchMatches('ЭКГ аппарати', 'ekg')).toBe(true);
    // Transliteration turns a Cyrillic query into the Latin brand spelling.
    expect(searchMatches('Samsung Galaxy', 'самсунг')).toBe(true);
    expect(searchMatches('Самсунг Galaxy', 'самсунг')).toBe(true);
    expect(searchMatches('Bosch Serie 4', 'самсунг')).toBe(false);
    expect(searchMatches('anything', '   ')).toBe(true);
  });

  it('filters a cached list without touching the network', () => {
    const organizations = [
      { id: '1', name: 'Mediapark', equipmentCount: 4 },
      { id: '2', name: 'Техномарт', equipmentCount: 2 },
    ];
    expect(filterLocal(organizations, 'media', (o) => o.name)).toHaveLength(1);
    expect(filterLocal(organizations, 'техно', (o) => o.name)[0].id).toBe('2');
    expect(filterLocal(organizations, 'texno', (o) => o.name)[0].id).toBe('2');
  });

  it('infers the device kind from Cyrillic names too', () => {
    expect(inferKind('Принтер HP LaserJet')).toBe('printer');
    expect(inferKind('ЭКГ аппарати')).toBe('other');
    expect(inferKind('Ноутбук Lenovo')).toBe('laptop');
  });
});

describe('accessory suggestions', () => {
  it('always offers the 220V cable, even for unknown devices', () => {
    expect(accessorySuggestions('Noma’lum apparat')[0]).toBe(DEFAULT_ACCESSORY);
    expect(accessorySuggestions('')[0]).toBe(DEFAULT_ACCESSORY);
  });

  it('suggests EKG accessories for EKG in Latin and Cyrillic', () => {
    const latin = accessorySuggestions('EKG apparati');
    const cyrillic = accessorySuggestions('ЭКГ аппарати');
    expect(latin).toContain('EKG kabeli');
    expect(cyrillic).toContain('EKG kabeli');
    expect(latin).toEqual(cyrillic);
  });

  it('suggests printer, laptop, phone, monitor and ultrasound accessories', () => {
    expect(accessorySuggestions('Epson printer')).toContain('USB kabel');
    expect(accessorySuggestions('Epson EcoTank L3150')).toContain('USB kabel');
    expect(accessorySuggestions('MacBook Air M1')).toContain('Quvvat adapteri');
    expect(accessorySuggestions('iPhone 13 Pro')).toContain('USB kabel');
    expect(accessorySuggestions('Dell UltraSharp 24')).toContain('HDMI kabel');
    expect(accessorySuggestions('Bosch Serie 4')).toContain('Pult');
    expect(accessorySuggestions('УЗИ аппарати')).toContain('USI datchigi');
  });

  it('adds the parts typed earlier in the workspace next to the built-in ones', () => {
    const saved = ['QA kristall detali', 'EKG kabeli'];
    const suggestions = accessorySuggestions('EKG apparati', saved);
    expect(suggestions).toContain('EKG kabeli');
    expect(suggestions).toContain('QA kristall detali');
    // A saved part that the built-in table already knows is not repeated.
    expect(suggestions.filter((item) => item === 'EKG kabeli')).toHaveLength(1);
    // An unknown device still offers its saved parts first-class.
    expect(accessorySuggestions('', ['QA kristall detali'])).toEqual([
      DEFAULT_ACCESSORY,
      'QA kristall detali',
    ]);
  });

  it('de-duplicates case- and alphabet-insensitively and keeps order', () => {
    expect(normalizeAccessoryList(['220V kabel', '220v KABEL', '  EKG kabeli  '])).toEqual([
      '220V kabel',
      'EKG kabeli',
    ]);
    expect(normalizeAccessoryList(['', '   '])).toEqual([]);
    expect(normalizeAccessoryList(Array.from({ length: 30 }, (_, i) => 'item ' + i))).toHaveLength(
      MAX_ACCESSORIES,
    );
  });
});

describe('export date ranges', () => {
  const now = new Date('2026-11-02T10:00:00.000Z');

  it('resolves the current Tashkent month and year', () => {
    const month = exportDateRange('month', null, null, now)!;
    expect(month).toEqual({
      from: '2026-10-31T19:00:00.000Z',
      to: '2026-11-30T19:00:00.000Z',
    });
    const year = exportDateRange('year', null, null, now)!;
    expect(year.from).toBe('2025-12-31T19:00:00.000Z');
    expect(year.to).toBe('2026-12-31T19:00:00.000Z');
  });

  it('resolves a custom inclusive range from / to', () => {
    expect(exportDateRange('custom', '2026-10-01', '2026-10-02', now)).toEqual({
      from: '2026-09-30T19:00:00.000Z',
      to: '2026-10-02T19:00:00.000Z',
    });
    // A missing or inverted end date falls back to the single start day.
    expect(exportDateRange('custom', '2026-10-01', '2026-09-01', now)).toEqual({
      from: '2026-09-30T19:00:00.000Z',
      to: '2026-10-01T19:00:00.000Z',
    });
    expect(exportDateRange('custom', 'nonsense', null, now)).toBeNull();
    expect(exportDateRange('all', null, null, now)).toBeNull();
  });

  it('validates real calendar days', () => {
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-2-8')).toBe(false);
    expect(tashkentDay(new Date('2026-11-01T20:00:00.000Z'))).toBe('2026-11-02');
  });
});

describe('intake payload with accessories', () => {
  const base = { name: 'EKG apparati', phone: '+998901234567' };

  it('accepts custom accessories', () => {
    expect(
      equipmentSchema.parse({ ...base, accessories: ['220V kabel', 'EKG kabeli'] }).accessories,
    ).toEqual(['220V kabel', 'EKG kabeli']);
  });

  it('rejects an oversized accessory list', () => {
    expect(() =>
      equipmentSchema.parse({
        ...base,
        accessories: Array.from({ length: MAX_ACCESSORIES + 1 }, (_, i) => 'item ' + i),
      }),
    ).toThrow();
  });
});
