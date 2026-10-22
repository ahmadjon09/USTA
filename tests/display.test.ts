import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  DATE_FORMATS,
  normalizePreferences,
  excelDateFormat,
} from '@/lib/display-preferences';
import { formatDate, formatTime } from '@/lib/utils';
import {
  readLocal,
  writeLocal,
  localStorageAvailable,
  setLocaleCookie,
} from '@/lib/client/storage';
import { api } from '@/lib/client/api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const sample = '2026-10-22T09:45:30Z';
describe('global date/time preferences', () => {
  it.each([
    ['dd.MM.yyyy', '22.10.2026'],
    ['dd/MM/yyyy', '22/10/2026'],
    ['yyyy-MM-dd', '2026-10-22'],
    ['dd MMM yyyy', '22 okt 2026'],
    ['dd-MMM', '22-okt'],
  ] as const)('renders %s consistently without ICU', (dateFormat, result) => {
    expect(formatDate(sample, 'latn', false, { ...DEFAULT_PREFERENCES, dateFormat })).toBe(result);
  });
  it('respects Cyrillic month names', () => {
    expect(
      formatDate(sample, 'cyrl', false, { ...DEFAULT_PREFERENCES, dateFormat: 'dd MMM yyyy' }),
    ).toBe('22 окт 2026');
  });
  it('combines date, 12-hour time, and seconds', () => {
    const preferences = { ...DEFAULT_PREFERENCES, timeFormat: '12h' as const, showSeconds: true };
    expect(formatDate(sample, 'latn', true, preferences)).toBe('22.10.2026, 02:45:30 PM');
  });
  it('handles 12-hour midnight and noon correctly', () => {
    const p = { ...DEFAULT_PREFERENCES, timeFormat: '12h' as const };
    expect(formatTime('2026-10-21T19:00:00Z', p)).toBe('12:00 AM');
    expect(formatTime('2026-10-22T07:00:00Z', p)).toBe('12:00 PM');
  });
  it('crosses the UTC+5 date boundary', () =>
    expect(formatDate('2026-12-31T23:00:00Z')).toBe('01.01.2027'));
  it('gracefully handles invalid dates', () => {
    expect(formatDate('bad')).toBe('—');
    expect(formatTime('bad')).toBe('—');
  });
  it('builds equivalent Excel formats', () => {
    expect(
      excelDateFormat(
        { ...DEFAULT_PREFERENCES, dateFormat: 'yyyy-MM-dd', timeFormat: '12h', showSeconds: true },
        true,
      ),
    ).toBe('yyyy-mm-dd hh:mm:ss AM/PM');
  });
  it('validates saved JSON values and drops unknown properties', () => {
    expect(
      normalizePreferences({
        locale: 'en',
        dateFormat: 'bad',
        textSize: 400,
        fontFamily: 'script',
        showSeconds: 'yes',
        injected: 'bad',
      }),
    ).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(
      normalizePreferences({ dateFormat: DATE_FORMATS[2], textSize: 'large', showSeconds: true }),
    ).toEqual({
      ...DEFAULT_PREFERENCES,
      dateFormat: 'yyyy-MM-dd',
      textSize: 'large',
      showSeconds: true,
    });
  });
});
describe('restricted browser storage', () => {
  it('keeps in-memory preferences when storage and cookies are forbidden', () => {
    vi.stubGlobal(
      'window',
      Object.defineProperty({}, 'localStorage', {
        get: () => {
          throw new DOMException('blocked', 'SecurityError');
        },
      }),
    );
    vi.stubGlobal(
      'document',
      Object.defineProperty({}, 'cookie', {
        set: () => {
          throw new DOMException('blocked', 'SecurityError');
        },
      }),
    );
    expect(localStorageAvailable()).toBe(false);
    expect(writeLocal('xolt-test-blocked', 'saved')).toBe(false);
    expect(readLocal('xolt-test-blocked')).toBe('saved');
    expect(() => setLocaleCookie('cyrl')).not.toThrow();
  });
  it('does not expose browser memory in server rendering', () => {
    expect(readLocal('xolt-test-blocked')).toBeNull();
  });
  it('handles quota errors without losing this session', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => 'old stored value',
        setItem: () => {
          throw new DOMException('full', 'QuotaExceededError');
        },
      },
    });
    expect(writeLocal('xolt-test-quota', 'value')).toBe(false);
    expect(readLocal('xolt-test-quota')).toBe('value');
  });
});
describe('preview network errors', () => {
  it('identifies a proxy HTML block instead of failing to parse JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<h1>Missing traffic access token</h1>', {
          status: 403,
          headers: { 'Content-Type': 'text/html' },
        }),
      ),
    );
    await expect(api('/api/bootstrap')).rejects.toMatchObject({
      status: 403,
      code: 'NON_JSON_RESPONSE',
    });
  });
  it('reports a network failure and keeps the original API error code', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('/api/bootstrap')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: 'Forbidden', code: 'FORBIDDEN' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    await expect(api('/api/settings')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Forbidden',
    });
  });
});
