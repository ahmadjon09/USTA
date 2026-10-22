'use client';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';
import { SWRConfig } from 'swr';
import type { Locale } from '@/lib/types';
import { fetcher } from '@/lib/client/api';
import { translate } from '@/lib/i18n';
import { formatDate, formatTime, weekDay } from '@/lib/utils';
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_KEY,
  normalizePreferences,
  type DisplayPreferences,
} from '@/lib/display-preferences';
import {
  readLocal,
  writeLocal,
  localStorageAvailable,
  setLocaleCookie,
} from '@/lib/client/storage';

interface LocaleContextValue {
  locale: Locale;
  t: (key: string) => string;
  toggleLocale: () => void;
  date: (value: string, withTime?: boolean) => string;
  time: (value: string) => string;
  dayOfWeek: (value: string) => string;
}
const LocaleContext = createContext<LocaleContextValue>({
  locale: 'latn',
  t: (k) => k,
  toggleLocale: () => {},
  date: (value) => formatDate(value),
  time: (value) => formatTime(value),
  dayOfWeek: (value) => weekDay(value),
});
export const useI18n = () => useContext(LocaleContext);
interface PreferencesContextValue {
  preferences: DisplayPreferences;
  updatePreferences: (patch: Partial<DisplayPreferences>) => void;
  resetPreferences: () => void;
  storageAvailable: boolean;
  hydrated: boolean;
}
const PreferencesContext = createContext<PreferencesContextValue>({
  preferences: DEFAULT_PREFERENCES,
  updatePreferences: () => {},
  resetPreferences: () => {},
  storageAvailable: true,
  hydrated: false,
});
export const usePreferences = () => useContext(PreferencesContext);
const ToastContext = createContext<(message: string, error?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);
const ImageViewerContext = createContext<(url: string, alt?: string) => void>(() => {});
/** Open any photo (device, handover receipt, table thumbnail) full-size. */
export const useImageViewer = () => useContext(ImageViewerContext);

export function Providers({
  children,
  initialLocale = 'latn',
}: {
  children: ReactNode;
  initialLocale?: Locale;
}) {
  const [preferences, setPreferences] = useState<DisplayPreferences>({
    ...DEFAULT_PREFERENCES,
    locale: initialLocale,
  });
  const preferencesRef = useRef(preferences);
  const [hydrated, setHydrated] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [toasts, setToasts] = useState<{ id: number; message: string; error: boolean }[]>([]);
  const [viewing, setViewing] = useState<{ url: string; alt: string } | null>(null);
  const viewImage = useCallback((url: string, alt = '') => setViewing({ url, alt }), []);
  useEffect(() => {
    if (!viewing) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewing(null);
    };
    document.addEventListener('keydown', key);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', key);
    };
  }, [viewing]);
  useEffect(() => {
    setStorageAvailable(localStorageAvailable());
    const read = () => {
      const saved = readLocal(PREFERENCES_KEY);
      if (saved) {
        try {
          const loaded = normalizePreferences(JSON.parse(saved), {
            ...DEFAULT_PREFERENCES,
            locale: initialLocale,
          });
          preferencesRef.current = loaded;
          setPreferences(loaded);
        } catch {}
      } else {
        // One-time migration from the original demo's locale key.
        const locale = readLocal('xolt-locale') ?? readLocal('ustax-locale');
        if (locale === 'latn' || locale === 'cyrl') {
          const loaded: DisplayPreferences = { ...preferencesRef.current, locale };
          preferencesRef.current = loaded;
          setPreferences(loaded);
        }
      }
    };
    read();
    setHydrated(true);
    const change = (event: StorageEvent) => {
      if (event.key === PREFERENCES_KEY) read();
    };
    window.addEventListener('storage', change);
    return () => window.removeEventListener('storage', change);
  }, [initialLocale]);
  useEffect(() => {
    if (!hydrated) return;
    preferencesRef.current = preferences;
    setStorageAvailable(writeLocal(PREFERENCES_KEY, JSON.stringify(preferences)));
    setLocaleCookie(preferences.locale);
    const root = document.documentElement;
    root.lang = preferences.locale === 'cyrl' ? 'uz-Cyrl' : 'uz';
    root.dataset.density = preferences.density;
    root.dataset.textSize = preferences.textSize;
    const families = {
      inter: "'Inter Variable', Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif",
      serif: "Georgia, 'Times New Roman', serif",
    };
    root.style.setProperty('--font-sans', families[preferences.fontFamily]);
    root.style.setProperty(
      '--text-scale',
      { small: '0.93', medium: '1', large: '1.16' }[preferences.textSize],
    );
    root.style.setProperty(
      '--body-text-weight',
      preferences.textWeight === 'medium' ? '500' : '400',
    );
  }, [preferences, hydrated]);
  const commitPreferences = useCallback((next: DisplayPreferences) => {
    // Persist in the originating user event, not just after paint. A quick Reload
    // immediately after changing a control must keep the selection too.
    preferencesRef.current = next;
    setStorageAvailable(writeLocal(PREFERENCES_KEY, JSON.stringify(next)));
    setLocaleCookie(next.locale);
    setPreferences(next);
  }, []);
  const updatePreferences = useCallback(
    (patch: Partial<DisplayPreferences>) => {
      commitPreferences(normalizePreferences({ ...preferencesRef.current, ...patch }));
    },
    [commitPreferences],
  );
  const resetPreferences = useCallback(
    () => commitPreferences({ ...DEFAULT_PREFERENCES }),
    [commitPreferences],
  );
  const localeValue = useMemo<LocaleContextValue>(
    () => ({
      locale: preferences.locale,
      t: (key) => translate(preferences.locale, key),
      toggleLocale: () =>
        updatePreferences({ locale: preferences.locale === 'latn' ? 'cyrl' : 'latn' }),
      date: (value, withTime = false) =>
        formatDate(value, preferences.locale, withTime, preferences),
      time: (value) => formatTime(value, preferences),
      dayOfWeek: (value) => weekDay(value, preferences.locale),
    }),
    [preferences, updatePreferences],
  );
  const toast = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((old) => [...old.slice(-2), { id, message, error }]);
    window.setTimeout(() => setToasts((old) => old.filter((t) => t.id !== id)), 5500);
  }, []);
  return (
    <SWRConfig
      value={{
        fetcher,
        // Workshop data changes through explicit mutations (which refresh on
        // their own), so focus/reopen must not spam the Worker: cached reads
        // are reused for 20 s and windows refocusing never revalidates.
        revalidateOnFocus: false,
        dedupingInterval: 20000,
        errorRetryCount: 2,
      }}
    >
    <PreferencesContext.Provider
      value={{ preferences, updatePreferences, resetPreferences, storageAvailable, hydrated }}
    >
      <LocaleContext.Provider value={localeValue}>
        <ToastContext.Provider value={toast}>
          <ImageViewerContext.Provider value={viewImage}>{children}</ImageViewerContext.Provider>
          {viewing && (
            <div
              className="image-viewer-overlay"
              role="dialog"
              aria-modal="true"
              aria-label={viewing.alt || translate(preferences.locale, 'viewPhoto')}
              onClick={() => setViewing(null)}
            >
              <button
                type="button"
                className="icon-button image-viewer-close"
                aria-label={translate(preferences.locale, 'close')}
                onClick={() => setViewing(null)}
              >
                <X size={20} />
              </button>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={viewing.url}
                alt={viewing.alt}
                onClick={(e) => e.stopPropagation()}
              />
              {viewing.alt && <p className="image-viewer-caption">{viewing.alt}</p>}
            </div>
          )}
          <div className="toast-stack" aria-live="polite">
            {toasts.map((item) => (
              <div key={item.id} className={`toast ${item.error ? 'toast-error' : ''}`}>
                {item.error ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}
                <span>{item.message}</span>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setToasts((old) => old.filter((t) => t.id !== item.id))}
                  aria-label={translate(preferences.locale, 'close')}
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </div>
        </ToastContext.Provider>
      </LocaleContext.Provider>
    </PreferencesContext.Provider>
    </SWRConfig>
  );
}
