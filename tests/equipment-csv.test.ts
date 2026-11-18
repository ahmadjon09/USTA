import { describe, expect, it } from 'vitest';
import seed from '@/db/d1/seeds/equipment-catalog.json';
import { createEquipmentCatalog, equipmentCatalogIndex } from '@/lib/equipment-catalog';
import { classifyEquipmentCondition, EQUIPMENT_CONDITIONS } from '@/lib/equipment-condition';
import { analyzeEquipmentCsv, decodeEquipmentCsv, MAX_CSV_BYTES } from '@/lib/equipment-csv';
import { translate } from '@/lib/i18n';

const catalog = equipmentCatalogIndex(seed);
const analyze = (csv: string) => analyzeEquipmentCsv(csv, catalog);

describe('equipment catalog resolution', () => {
  it.each([
    ['rentgen', 'X-Ray Machine'],
    ['рентген', 'X-Ray Machine'],
    ['XRay Machine', 'X-Ray Machine'],
    ['рентген аппарати', 'X-Ray Machine'],
    ['Rentegn aparat', 'X-Ray Machine'],
    ['X-Ray machin', 'X-Ray Machine'],
    ['USI', 'Stationary Ultrasound Machine'],
    ['УЗИ', 'Stationary Ultrasound Machine'],
    ['U.S.I.', 'Stationary Ultrasound Machine'],
    ['Ultratovush apparati', 'Stationary Ultrasound Machine'],
    ['ЭКГ', 'Electrocardiograph (ECG)'],
    ['spektrofotometre', 'Spectrophotometer'],
    ['Phakoemulsification machine', 'Phacoemulsification Machine'],
  ])('matches %s to %s without a remote lookup', (input, nameEn) => {
    const match = catalog.resolve([input]);
    expect(match.kind).toBe('matched');
    expect(match.candidates[0].reference.nameEn).toBe(nameEn);
  });

  it('keeps close models distinct, and proposes but does not confirm an unknown model', () => {
    expect(catalog.resolve(['mobile xray']).candidates[0].reference.nameEn).toBe(
      'Mobile X-Ray Machine',
    );
    const match = catalog.resolve(['Hematology Analyzer (5-Diff)']);
    expect(match.kind).toBe('unmatched');
    expect(match.candidates[0].reference.nameEn).toBe('Hematology Analyzer (3-Diff)');
    expect(catalog.resolve(['???'])).toEqual({ kind: 'missing-name', candidates: [] });
    expect(createEquipmentCatalog([]).resolve(['Rentgen'])).toEqual({
      kind: 'unmatched',
      candidates: [],
    });
  });

  it('flags aliases shared by two entries and uses other columns to break a tie', () => {
    const shared = createEquipmentCatalog(
      seed.slice(0, 2).map((entry) => ({ ...entry, aliases: ['ABC'] })),
    );
    expect(shared.resolve(['ABC'])).toMatchObject({
      kind: 'ambiguous',
      candidates: [{ score: 1 }, { score: 1 }],
    });
    expect(shared.resolve(['ABC', seed[1].nameRu]).candidates[0].reference.id).toBe(seed[1].id);
    expect(shared.resolve(['ABC', seed[1].nameRu]).kind).toBe('matched');
  });

  it('reuses the in-memory index for the same startup snapshot', () => {
    expect(equipmentCatalogIndex(seed)).toBe(catalog);
    expect(equipmentCatalogIndex([...seed])).not.toBe(catalog);
  });
});

describe('Qo‘shimcha holat', () => {
  it.each([
    ['Тузатилди', 'tuzatildi'],
    ['TuZaLmAdI', 'tuzalmadi'],
    ['ЯРОҚСИЗ', 'yaroqsiz'],
    ['repairing', 'tuzalmadi'],
    ['Не отремонтировано', 'tuzalmadi'],
    ['Scrapped', 'yaroqsiz'],
  ])('validates the dedicated status %s as %s', (input, condition) => {
    expect(classifyEquipmentCondition([input], [])).toEqual({
      condition,
      conditionSource: 'status',
      conditionReview: null,
    });
  });

  it.each([
    ['Replaced the fuse; tested OK.', 'tuzatildi'],
    ['Неделю назад был в ремонте, сейчас отремонтирован', 'tuzatildi'],
    ['Ta’mir qilindi, ishga tushirildi.', 'tuzatildi'],
    ['Part ordered; not yet repaired.', 'tuzalmadi'],
    ['Not currently fixed.', 'tuzalmadi'],
    ['Устройство не отремонтировано; требуется деталь.', 'tuzalmadi'],
    ['Qurilma tuzatilmadi.', 'tuzalmadi'],
    ['Could not fix the device.', 'tuzalmadi'],
    ['It cannot be repaired until the parts arrive.', 'tuzalmadi'],
    ['Repair failed; beyond repair.', 'yaroqsiz'],
    ['Устройство не подлежит ремонту.', 'yaroqsiz'],
    ['Qurilma hisobdan chiqarildi.', 'yaroqsiz'],
  ])('classifies maintenance evidence %s safely', (input, condition) => {
    expect(classifyEquipmentCondition([], [input])).toEqual({
      condition,
      conditionSource: 'notes',
      conditionReview: null,
    });
  });

  it('flags conflicts, unknown statuses, missing evidence and unconfirmed plans', () => {
    const unresolved = { condition: 'tuzalmadi', conditionSource: 'default' };
    expect(classifyEquipmentCondition(['tuzatildi'], ['Not yet repaired'])).toEqual({
      ...unresolved,
      conditionReview: 'conflicting-evidence',
    });
    expect(classifyEquipmentCondition(['returned'], [])).toEqual({
      ...unresolved,
      conditionReview: 'missing-evidence',
    });
    expect(classifyEquipmentCondition(['x12'], ['tested OK'])).toEqual({
      condition: 'tuzatildi',
      conditionSource: 'notes',
      conditionReview: 'unknown-status',
    });
    for (const note of [
      'It may be scrapped.',
      'Can be repaired.',
      'Not beyond repair.',
      'Yaroqsiz emas.',
    ])
      expect(classifyEquipmentCondition([], [note])).toEqual({
        ...unresolved,
        conditionReview: 'missing-evidence',
      });
  });
});

describe('automatic CSV analysis', () => {
  it('discovers catalog languages and preserves the original while cleaning its spelling', () => {
    const report = analyze(
      "\ufeffРусча (RU),O'zbekcha (UZ),English (EN)\r\nСмотровая лампа,Ko'rikxa chirоq,Examination Lamp\r\n",
    );
    expect(report.kind).toBe('catalog');
    expect(report.columns.map((column) => [column.role, column.language])).toEqual([
      ['name', 'ru'],
      ['name', 'uz'],
      ['name', 'en'],
    ]);
    expect(report.summary).toEqual({
      total: 1,
      matched: 1,
      nameReview: 0,
      conditionReview: 1,
      rowReview: 0,
    });
    expect(report.rows[0]).toMatchObject({
      row: 2,
      originalName: "Ko'rikxa chirоq",
      normalizedName: 'Ko‘rik chirog‘i',
      catalogId: 'MED-177',
      condition: 'tuzalmadi',
      conditionReview: 'missing-evidence',
    });
  });

  it('recognizes fields across languages and respects the explicit condition over lifecycle status', () => {
    const report = analyze(
      [
        'Инвентарный номер;Qurilma nomi;Дата;Бўлим;Status;Qo‘shimcha holat;Примечание',
        '0005;X-Ray Machine;2026-11-18;Рентгенология;returned;yaroqsiz;Не подлежит ремонту',
        '0006;УЗИ;2026-11-17;УЗИ;returned;;"Fuse replaced;\ntested OK"',
        '0007;рентген;2026-11-14;Рентгенология;repairing;;Awaiting spare parts',
      ].join('\n'),
    );
    expect(report.kind).toBe('equipment');
    expect(report.columns.map(({ role }) => role)).toEqual([
      'id',
      'name',
      'date',
      'department',
      'status',
      'condition',
      'notes',
    ]);
    expect(report.rows.map(({ condition }) => condition)).toEqual([
      'yaroqsiz',
      'tuzatildi',
      'tuzalmadi',
    ]);
    expect(report.rows.every(({ condition }) => EQUIPMENT_CONDITIONS.includes(condition))).toBe(
      true,
    );
    expect(report.rows[0].source['Инвентарный номер']).toBe('0005');
    expect(report.rows[1].source.Примечание).toBe('Fuse replaced;\ntested OK');
  });

  it('uses row values with generic headers and flags contradictory or unknown names with proposals', () => {
    const report = analyze('A,B,C\nUSI,ready,2026-11-17\nрентген,pending,2026-11-18');
    expect(report.columns.map(({ role }) => role)).toEqual(['name', 'status', 'date']);
    const mixed = analyze(
      'UZ,EN,Notes\nRentgen,X-Ray Machine,Repaired\nRentgen,MRI Scanner,Scrapped\nLaser Cutter,,Repair pending\n,,No note',
    );
    expect(mixed.rows.map(({ nameMatch }) => nameMatch)).toEqual([
      'matched',
      'ambiguous',
      'unmatched',
      'missing-name',
    ]);
    expect(mixed.rows[1].catalogId).toBeNull();
    expect(mixed.rows[1].candidates.map((candidate) => candidate.catalogId)).toEqual([
      'MED-056',
      'MED-064',
    ]);
    expect(mixed.rows[2]).toMatchObject({
      catalogId: null,
      normalizedName: 'Lazerli terapevtik apparat',
    });
  });

  it('does not shift or discard cells on malformed-width rows, including duplicate headings', () => {
    const report = analyze(
      '\r\nDevice;Notes;Notes\n"рентген";"Technician wrote ""not fixed""";\n\nUSI;\nEKG;pending;;extra',
    );
    expect(report.columns.map(({ header }) => header)).toEqual(['Device', 'Notes', 'Notes (2)']);
    expect(report.rows).toHaveLength(3);
    expect(report.rows[0].source.Notes).toContain('"not fixed"');
    expect(report.rows[1]).toMatchObject({
      rowReview: 'column-count',
      source: { Device: 'USI', Notes: '', 'Notes (2)': '' },
    });
    expect(report.rows[2]).toMatchObject({ rowReview: 'column-count', extraValues: ['extra'] });
  });

  it('accepts TSV and common Unicode/Russian CSV encodings', () => {
    expect(analyze('Device\tStatus\nUSI\tfixed').rows[0].condition).toBe('tuzatildi');
    const utf16 = Uint8Array.from(Buffer.from('\ufeffИмя;Аппарат\n01;УЗИ', 'utf16le'));
    expect(decodeEquipmentCsv(utf16.buffer)).toBe('Имя;Аппарат\n01;УЗИ');
    const cp1251 = Uint8Array.of(0xd3, 0xc7, 0xc8);
    if (new TextDecoder('windows-1251').decode(cp1251) === 'УЗИ')
      expect(decodeEquipmentCsv(cp1251.buffer)).toBe('УЗИ');
  });

  it('rejects unclosed quotes, empty data and files outside the bounds', () => {
    expect(() => analyze('Name,Notes\nRentgen,"Could not fix')).toThrow('invalid');
    expect(() => analyze('Name\n\n')).toThrow('empty');
    expect(() => analyze('Name\n' + '\nUSI\n'.repeat(5001))).toThrow('too-many-rows');
    expect(() => analyze('Name,'.repeat(65) + '\nUSI,')).toThrow('too-many-columns');
    expect(() => decodeEquipmentCsv(new ArrayBuffer(MAX_CSV_BYTES + 1))).toThrow('too-large');
  });

  it('keeps file format names legible in Latin and Cyrillic UI', () => {
    expect(translate('latn', 'csvCondition')).toBe('Qo‘shimcha holat');
    expect(translate('cyrl', 'csvCondition')).toBe('Қўшимча ҳолат');
    expect(translate('cyrl', 'csvDownload')).toContain('JSON');
  });
});
