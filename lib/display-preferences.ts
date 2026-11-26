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
  /** Device-only: hide the intake form's floating AI panel. */
  hideIntakeAi: boolean;
  /** Device-only: hide the workspace AI page and its navigation entry. */
  hideWorkspaceAi: boolean;
  /** Device-only: keep a text-only AI session open for wake-word questions. */
  alwaysOnAi: boolean;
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
  hideIntakeAi: false,
  hideWorkspaceAi: false,
  alwaysOnAi: false,
};
export const PREFERENCES_KEY = 'xolt.preferences.v1';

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
    locale: pick('locale', ['latn', 'cyrl'], fallback.locale),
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
    hideIntakeAi:
      typeof input.hideIntakeAi === 'boolean' ? input.hideIntakeAi : fallback.hideIntakeAi,
    hideWorkspaceAi:
      typeof input.hideWorkspaceAi === 'boolean' ? input.hideWorkspaceAi : fallback.hideWorkspaceAi,
    alwaysOnAi: typeof input.alwaysOnAi === 'boolean' ? input.alwaysOnAi : fallback.alwaysOnAi,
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
