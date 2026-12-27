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
