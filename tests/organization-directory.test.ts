import { describe, expect, it } from 'vitest';
import institutionSeed from '@/db/d1/seeds/namangan-institutions.json';
import {
  indexOrganizationDirectory,
  normalizeOrganizationName,
  searchOrganizations,
} from '@/lib/organization-directory';
import { equipmentSchema, equipmentUpdateSchema } from '@/lib/validation';

const { groups, districtNames } = indexOrganizationDirectory({ ...institutionSeed, saved: [] });

describe('Namangan institution suggestions', () => {
  it('indexes every row in its district, keeping Namangan city and the two districts separate', () => {
    expect(districtNames.size).toBe(14);
    expect(Object.fromEntries([...groups].map(([id, items]) => [id, items.length]))).toEqual({
      'chortoq-tumani': 21,
      'chust-tumani': 20,
      'davlatobod-tumani': 10,
      'kosonsoy-tumani': 20,
      'mingbuloq-tumani': 13,
      'namangan-shahri': 39,
      'namangan-tumani': 14,
      'norin-tumani': 15,
      'pop-tumani': 28,
      'toraqorgon-tumani': 18,
      'uchqorgon-tumani': 18,
      'uychi-tumani': 16,
      'yangi-namangan-tumani': 8,
      'yangiqorgon-tumani': 20,
    });
    expect(groups.has(null)).toBe(false);
    expect(
      groups.get('chortoq-tumani')?.every((item) => item.districtId === 'chortoq-tumani'),
    ).toBe(true);
  });

  it('finds Cyrillic spellings, abbreviations, English and Russian facility types, and typos without confusing numbers', () => {
    const choices = groups.get('chortoq-tumani')!;
    expect(normalizeOrganizationName('Тўрақўрғон тумани')).toBe(
      normalizeOrganizationName('To‘raqo‘rg‘on tumani'),
    );
    for (const query of [
      '51-сонли Оилавий',
      'ОП №51',
      'family clinic no. 51',
      'семейная поликлиника 51',
    ]) {
      expect(searchOrganizations(choices, query).map(({ id }) => id)).toEqual(['NAM-002']);
    }
    expect(searchOrganizations(choices, 'sanatoriyais')[0]?.id).toBe('NAM-001');
    expect(searchOrganizations(choices, '52 ОП').map(({ id }) => id)).toEqual(['NAM-003']);
  });

  it('prefers a saved name over the same directory entry only in that district', () => {
    const saved = {
      id: 'local',
      name: 'Чортоқ болалар санаторийаси',
      districtId: 'chortoq-tumani',
    };
    const sameNameOtherDistrict = { ...saved, id: 'other', districtId: 'chust-tumani' };
    const legacy = { ...saved, id: 'legacy', districtId: null };
    const { groups } = indexOrganizationDirectory({
      ...institutionSeed,
      saved: [saved, sameNameOtherDistrict, legacy],
    });
    for (const item of [saved, sameNameOtherDistrict, legacy]) {
      const results = searchOrganizations(groups.get(item.districtId)!, item.name);
      expect(results.map(({ id, source }) => [id, source])).toEqual([[item.id, 'saved']]);
    }
  });
});

it('accepts an optional slug or null for an organization district while retaining name-only clients', () => {
  const minimum = { name: 'EKG', phone: '+998901234567' };
  expect(equipmentSchema.parse({ ...minimum, organizationName: 'Legacy' })).toMatchObject({
    organizationName: 'Legacy',
  });
  expect(
    equipmentSchema.parse({ ...minimum, organizationDistrictId: 'chust-tumani' })
      .organizationDistrictId,
  ).toBe('chust-tumani');
  expect(
    equipmentUpdateSchema.parse({ version: 1, organizationDistrictId: null })
      .organizationDistrictId,
  ).toBeNull();
  for (const invalid of ['_other', '', 'Chust tumani', 'chust-tumani\u001fextra'])
    expect(equipmentSchema.safeParse({ ...minimum, organizationDistrictId: invalid }).success).toBe(
      false,
    );
});
