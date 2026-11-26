import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  VOICE_ASK_FIELDS,
  VOICE_SOUND_FILES,
  VOICE_SOUND_LABELS,
  promptSoundKeys,
  soundKeyForField,
  voiceSoundUrl,
} from '@/lib/voice-sounds';

const soundsDir = fileURLToPath(new URL('../public/sounds/', import.meta.url));
const available = new Set(readdirSync(soundsDir));

describe('tayyor savol audiolari', () => {
  it('har bir audio kaliti sounds papkasidagi haqiqiy faylga ishora qiladi', () => {
    for (const [key, file] of Object.entries(VOICE_SOUND_FILES)) {
      expect(available.has(file), `${key} -> ${file}`).toBe(true);
      expect(file.endsWith('.wav')).toBe(true);
    }
  });

  it('model aytadigan har bir maydon nomi audioga moslanadi', () => {
    for (const field of VOICE_ASK_FIELDS) expect(soundKeyForField(field)).not.toBeNull();
    // Forma maydon nomlari va eski variantlar ham ishlaydi.
    expect(soundKeyForField('name')).toBe('name');
    expect(soundKeyForField('phone')).toBe('phone');
    expect(soundKeyForField('serialNumber')).toBe('serialNumber');
    expect(soundKeyForField('ownerName')).toBe('ownerName');
    expect(soundKeyForField('organizationName')).toBe('organizationName');
    expect(soundKeyForField('tuman')).toBe('district');
    expect(soundKeyForField('issue')).toBe('issue');
    expect(soundKeyForField('accessories')).toBe('accessories');
    expect(soundKeyForField('repairNote')).toBe('repairNote');
    expect(soundKeyForField('returned')).toBe('returned');
    expect(soundKeyForField('holati')).toBe('condition');
    expect(soundKeyForField('order_raqami')).toBe('orderNumber');
    expect(soundKeyForField('  qurilma_nomi  ')).toBe('name');
    expect(soundKeyForField('notanish_maydon')).toBeNull();
  });

  it("maydonlar orasida 'endi' qo'shimchasi izchil qo'llanadi", () => {
    expect(promptSoundKeys('orderNumber', false)).toEqual(['orderNumber']);
    expect(promptSoundKeys('orderNumber', true)).toEqual(['next', 'orderNumber']);
    expect(promptSoundKeys('condition', true)).toEqual(['next', 'condition']);
    expect(promptSoundKeys('name', true)).toEqual(['next', 'name']);
    // "endi" ning o'zi takrorlanmaydi.
    expect(promptSoundKeys('next', true)).toEqual(['next']);
  });

  it("fayl nomidagi bo'sh joy URL da to'g'ri kodlanadi", () => {
    expect(voiceSoundUrl('orderNumber')).toBe('/sounds/order_raqamini%20ayting.wav');
    expect(voiceSoundUrl('activation')).toBe('/sounds/yangi_qruma_yoki_topshiramizmi.wav');
    expect(voiceSoundUrl('next')).toBe('/sounds/endi.wav');
  });

  it('har bir audio uchun zaxira matn mavjud', () => {
    for (const key of Object.keys(VOICE_SOUND_FILES))
      expect(VOICE_SOUND_LABELS[key as keyof typeof VOICE_SOUND_FILES].length).toBeGreaterThan(0);
  });
});
