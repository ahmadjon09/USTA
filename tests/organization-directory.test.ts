import { describe, expect, it } from 'vitest';
import institutionSeed from '@/db/d1/seeds/namangan-institutions.json';
import {
  indexOrganizationDirectory,
  matchDistrictName,
  matchOrganizationName,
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

describe('spoken institution and district resolution', () => {
  const pop = groups.get('pop-tumani')!;

  it('resolves an abbreviated spoken facility to the existing directory entry', () => {
    for (const spoken of [
      'Pop tumani 22 o.p.',
      'Pop tuman 22 OP',
      'Поп тумани 22 о.п.',
      'pop tumani 22-son oilaviy poliklinikasi',
    ])
      expect(matchOrganizationName(pop, spoken)?.id).toBe('NAM-156');
  });

  it('resolves spoken abbreviations and their full forms in both directions', () => {
    expect(matchOrganizationName(pop, 'Pop tumani Chodak oshp')?.name).toBe(
      'Pop tuman Chodak oilaviy shifokorlik punkti',
    );
    expect(matchOrganizationName(pop, 'Pop tuman Chodak-2 OSHP')?.name).toBe(
      'Pop tuman Chodak-2 oilaviy shifokorlik punkti',
    );
    expect(matchOrganizationName(pop, 'Pop tuman ttb')?.name).toBe(
      'Pop tuman tibbiyot birlashmasi',
    );
    // "Uyg'ur" and "Uyg'ursoy" are two different points, not one prefix.
    expect(matchOrganizationName(pop, 'Uyg‘ursoy OSHP')?.name).toBe('Uyg`ursoy OSHP');
    expect(matchOrganizationName(pop, "Pop tumani Uyg'ur OSHP")?.name).toBe(
      "Pop tumani Uyg'ur oilaviy shifokorlik punkti",
    );
  });

  it('resolves every directory entry to itself', () => {
    for (const items of groups.values())
      for (const item of items) expect(matchOrganizationName(items, item.name)?.id).toBe(item.id);
  });

  it('never picks a name the workshop did not say', () => {
    // No matching number, an unknown word, and a tie all stay unresolved so
    // the technician keeps the spoken name instead of a wrong existing one.
    expect(matchOrganizationName(pop, 'Pop tumani 99 o.p.')).toBeNull();
    expect(matchOrganizationName(pop, 'Yangi klinika')).toBeNull();
    expect(matchOrganizationName(pop, 'Pop tuman poliklinika')).toBeNull();
  });

  it('matches spoken districts in both alphabets and keeps the city apart', () => {
    const all = institutionSeed.districts;
    expect(matchDistrictName(all, 'Pop tumani')?.id).toBe('pop-tumani');
    expect(matchDistrictName(all, 'Поп тумани')?.id).toBe('pop-tumani');
    expect(matchDistrictName(all, 'Namangan shahri')?.id).toBe('namangan-shahri');
    expect(matchDistrictName(all, 'Namangan tumani')?.id).toBe('namangan-tumani');
    expect(matchDistrictName(all, 'Namangan')).toBeNull();
    expect(matchDistrictName(all, 'Chust shahri')?.id).not.toBe('chust-tumani');
  });
});
