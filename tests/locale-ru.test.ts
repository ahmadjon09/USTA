import { describe, expect, it } from 'vitest';
import { translate } from '@/lib/i18n';
import { normalizePreferences, DEFAULT_PREFERENCES } from '@/lib/display-preferences';
import { weekDay } from '@/lib/utils';

describe('Russian locale', () => {
  it('translates the new controls and falls back to the Latin copy for missing keys', () => {
    expect(translate('ru', 'organizations')).toBe('Организации');
    expect(translate('ru', 'nextPage')).toBe('Следующая страница');
    expect(translate('ru', 'tools')).toBe('Инструменты');
    expect(translate('ru', 'someUnknownKey')).toBe('someUnknownKey');
  });

  it('keeps Latin Uzbek and Cyrillic Uzbek unchanged', () => {
    expect(translate('latn', 'tools')).toBe('Vositalar');
    expect(translate('cyrl', 'tools')).not.toBe(translate('ru', 'tools'));
  });

  it('accepts ru as a stored preference and rejects unknown values', () => {
    expect(normalizePreferences({ locale: 'ru' } as never).locale).toBe('ru');
    expect(normalizePreferences({ locale: 'xx' } as never).locale).toBe(DEFAULT_PREFERENCES.locale);
  });

  it('uses Russian weekday abbreviations for ru', () => {
    expect(weekDay('2026-12-28T06:00:00Z', 'ru')).toBe('Пн');
  });
});

describe('Russian coverage', () => {
  it('has a Russian string for every Uzbek key', async () => {
    const { words } = await import('@/lib/i18n');
    const missing = Object.keys(words).filter((key) => translate('ru', key) === words[key]);
    expect(missing).toEqual([]);
  });
});
