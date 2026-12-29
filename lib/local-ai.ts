import type { EquipmentCatalog } from './equipment-catalog';

/**
 * Local, deterministic post-processing for text produced by on-device ASR.
 * It never calls a cloud model and never invents a device fact or diagnosis.
 */

/** Serial numbers are identifiers, not prose: retain letters/digits only. */
export function compactSerialNumber(value: string): string {
  return value.replace(/[^\p{L}\p{N}]/gu, '');
}

/** Remove control characters and normalize spacing/punctuation without rewriting meaning. */
export function cleanLocalText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200d\ufeff]/g, ' ')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([,;:])(?=\S)/g, '$1 ')
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '')
    .trim();
}

/** Remove only standalone ASR fillers at the edges of a dictated issue. */
export function suggestLocalIssue(value: string): string {
  const cleaned = cleanLocalText(value);
  const withoutFillers = cleaned
    .replace(/^(?:(?:umm|eh|ah|ye)[\s,.;:!?]+)+/i, '')
    .replace(/(?:[\s,.;:!?]+(?:umm|eh|ah|ye))+$/i, '')
    .trim();
  return withoutFillers || cleaned;
}

/** Use an unambiguous catalog match as a local suggestion; otherwise keep cleaned speech. */
export function suggestLocalDeviceName(value: string, catalog?: EquipmentCatalog): string {
  const cleaned = cleanLocalText(value);
  if (!cleaned || !catalog) return cleaned;
  const match = catalog.resolve([cleaned]);
  const best = match.candidates[0];
  return match.kind === 'matched' && best ? best.reference.nameUz : cleaned;
}

/** Apply the same local rules to both the field microphone and full voice assistant. */
export function normalizeLocalAiField(
  field: 'name' | 'serialNumber' | 'issue',
  value: string,
  catalog?: EquipmentCatalog,
): string {
  if (field === 'serialNumber') return compactSerialNumber(value);
  if (field === 'name') return suggestLocalDeviceName(value, catalog);
  return suggestLocalIssue(value);
}
