import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, normalizePreferences, resolveTheme } from '@/lib/display-preferences';

describe('mavzu (theme) sozlamasi', () => {
  it('standart qiymat tizimga bog‘liq', () => {
    expect(DEFAULT_PREFERENCES.theme).toBe('system');
  });

  it('noto‘g‘ri qiymat standartga tushadi', () => {
    expect(normalizePreferences({ theme: 'neon' }).theme).toBe('system');
    expect(normalizePreferences({ theme: 'dark' }).theme).toBe('dark');
  });

  it('tizim qorong‘i bo‘lsa va tanlov tizim bo‘lsa, qorong‘i chiqadi', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('aniq tanlov tizimni bekor qiladi', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

import { nextTheme } from '@/lib/display-preferences';

describe('mavzu almashtirgich', () => {
  it('tizim -> yorug‘ -> qorong‘i -> tizim tartibida aylanadi', () => {
    expect(nextTheme('system')).toBe('light');
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('system');
  });
});

import { translate as translateCyrl } from '../lib/i18n';
describe('mavzu yorliqlari kirill (uz cyrl)', () => {
  it('theme kalitlari bo‘sh emas va lotin emas', () => {
    for (const k of ['theme', 'themeSystem', 'themeLight', 'themeDark']) {
      const v = translateCyrl('cyrl' as never, k);
      expect(v).not.toBe(k);
      expect(v).not.toMatch(/[A-Za-z]/);
    }
  });
});
