import type { Locale } from './types';

export const DATE_FORMATS = [
  'dd.MM.yyyy',
  'dd/MM/yyyy',
  'yyyy-MM-dd',
  'dd MMM yyyy',
  'dd-MMM',
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export interface DisplayPreferences {
  locale: Locale;
  dateFormat: DateFormat;
  timeFormat: '24h' | '12h';
  showSeconds: boolean;
  fontFamily: 'inter' | 'system' | 'serif';
  textSize: 'small' | 'medium' | 'large';
  textWeight: 'regular' | 'medium';
  density: 'comfortable' | 'compact';
  relativeTime: boolean;
  /** 'auto' follows the device; 'reduced' disables cosmetic motion. */
  motion: 'auto' | 'reduced';
  /** Locally persisted list pagination; bounded again by the API. */
  pageSize: 8 | 16 | 32;
  /** 'system' follows the device color scheme. */
  theme: 'system' | 'light' | 'dark';
}
export const DEFAULT_PREFERENCES: DisplayPreferences = {
  locale: 'latn',
  dateFormat: 'dd.MM.yyyy',
  timeFormat: '24h',
  showSeconds: false,
  fontFamily: 'inter',
  textSize: 'medium',
  textWeight: 'regular',
  density: 'comfortable',
  relativeTime: true,
  motion: 'auto',
  pageSize: 8,
  theme: 'system',
};
export const PREFERENCES_KEY = 'xolt.preferences.v1';

/** Mavzu almashtirgichning keyingi qiymati: tizim -> yorug‘ -> qorong‘i -> tizim. */
export function nextTheme(theme: DisplayPreferences['theme']): DisplayPreferences['theme'] {
  return theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system';
}

/** Mavzu tanlovi: tizim, yorug‘ yoki qorong‘i. Qiymat hujjatdan (layout) oldin o‘qiladi. */
export function resolveTheme(
  theme: DisplayPreferences['theme'],
  systemDark: boolean,
): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  return systemDark ? 'dark' : 'light';
}

// Ignore corrupt/older/unknown values, rather than crashing the whole application.
export function normalizePreferences(
  value: unknown,
  fallback = DEFAULT_PREFERENCES,
): DisplayPreferences {
  if (!value || typeof value !== 'object') return { ...fallback };
  const input = value as Record<string, unknown>;
  const pick = <T extends string>(
    key: keyof DisplayPreferences,
    options: readonly T[],
    defaultValue: T,
  ): T =>
    typeof input[key] === 'string' && options.includes(input[key] as T)
      ? (input[key] as T)
      : defaultValue;
  return {
    locale: pick('locale', ['latn', 'cyrl', 'ru'], fallback.locale),
    dateFormat: pick('dateFormat', DATE_FORMATS, fallback.dateFormat),
    timeFormat: pick('timeFormat', ['24h', '12h'], fallback.timeFormat),
    showSeconds: typeof input.showSeconds === 'boolean' ? input.showSeconds : fallback.showSeconds,
    fontFamily: pick('fontFamily', ['inter', 'system', 'serif'], fallback.fontFamily),
    textSize: pick('textSize', ['small', 'medium', 'large'], fallback.textSize),
    textWeight: pick('textWeight', ['regular', 'medium'], fallback.textWeight),
    density: pick('density', ['comfortable', 'compact'], fallback.density),
    relativeTime:
      typeof input.relativeTime === 'boolean' ? input.relativeTime : fallback.relativeTime,
    motion: pick('motion', ['auto', 'reduced'], fallback.motion),
    pageSize: ([8, 16, 32] as unknown[]).includes(input.pageSize)
      ? (input.pageSize as 8 | 16 | 32)
      : fallback.pageSize,
    theme: pick('theme', ['system', 'light', 'dark'], fallback.theme),
  };
}

export function excelDateFormat(preferences: DisplayPreferences, withTime = false) {
  const dates: Record<DateFormat, string> = {
    'dd.MM.yyyy': 'dd.mm.yyyy',
    'dd/MM/yyyy': 'dd/mm/yyyy',
    'yyyy-MM-dd': 'yyyy-mm-dd',
    'dd MMM yyyy': 'dd mmm yyyy',
    'dd-MMM': 'dd-mmm',
  };
  const clock =
    preferences.timeFormat === '12h'
      ? `hh:mm${preferences.showSeconds ? ':ss' : ''} AM/PM`
      : `hh:mm${preferences.showSeconds ? ':ss' : ''}`;
  return dates[preferences.dateFormat] + (withTime ? ' ' + clock : '');
}
