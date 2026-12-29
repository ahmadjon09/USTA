import { describe, expect, it } from 'vitest';
import { createEquipmentCatalog } from '@/lib/equipment-catalog';
import {
  cleanLocalText,
  compactSerialNumber,
  normalizeLocalAiField,
  suggestLocalDeviceName,
  suggestLocalIssue,
} from '@/lib/local-ai';

const catalog = createEquipmentCatalog([
  {
    id: 'MED-001',
    nameUz: 'Mindray DP-10',
    nameRu: 'Mindray DP-10',
    nameEn: 'Mindray DP-10',
    aliases: ['DP10'],
  },
  {
    id: 'MED-002',
    nameUz: 'EKG apparati',
    nameRu: 'ЭКГ аппарат',
    nameEn: 'ECG device',
    aliases: [],
  },
]);

describe('local AI field post-processing', () => {
  it('compacts every separator from an AI-filled serial number', () => {
    expect(compactSerialNumber('ABC-12, 34')).toBe('ABC1234');
    expect(compactSerialNumber('12, 34, 56')).toBe('123456');
    expect(compactSerialNumber(' 001 B / 09 ')).toBe('001B09');
    expect(compactSerialNumber('AБ-12')).toBe('AБ12');
  });

  it('cleans ASR spacing and punctuation without changing the words', () => {
    expect(cleanLocalText('  EKG   apparati ,  kabel  ')).toBe('EKG apparati, kabel');
    expect(cleanLocalText('Datchik\u0000 ulanmayapti...  ')).toBe('Datchik ulanmayapti...');
  });

  it('uses an unambiguous local catalog suggestion for a device name', () => {
    expect(suggestLocalDeviceName('  Mindray   DP-10 , ', catalog)).toBe('Mindray DP-10');
    expect(normalizeLocalAiField('name', 'EKG   apparati', catalog)).toBe('EKG apparati');
    expect(suggestLocalDeviceName('  Custom   device  ', catalog)).toBe('Custom device');
  });

  it('cleans edge fillers from an issue while preserving the reported fault', () => {
    expect(suggestLocalIssue('  umm,  datchik   ulanmayapti ,  kabel  eh  ')).toBe(
      'datchik ulanmayapti, kabel',
    );
    expect(suggestLocalIssue('Datchik ulanmayapti, kabel bor')).toBe(
      'Datchik ulanmayapti, kabel bor',
    );
  });

  it('applies serial compaction through the shared field normalizer', () => {
    expect(normalizeLocalAiField('serialNumber', 'ABC-12, 34', catalog)).toBe('ABC1234');
    expect(normalizeLocalAiField('issue', 'eh,  kabel   ulanmayapti', catalog)).toBe(
      'kabel ulanmayapti',
    );
  });
});
