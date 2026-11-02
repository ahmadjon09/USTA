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
import { SWRConfig, useSWRConfig } from 'swr';
import type { Locale, Organization, SparePart } from '@/lib/types';
import { api, fetcher } from '@/lib/client/api';
import { mergeSpareParts, newSpareParts, sparePartKey } from '@/lib/spare-parts';
import { normalizeSearch } from '@/lib/search-normalize';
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

/**
 * In-memory organization cache.
 *
 * The bootstrap payload already carries the workspace's organizations, so the
 * list is hydrated once on first load and every autocomplete filters it
 * locally. No keystroke ever reaches the Worker. `ensureLoaded()` is a
 * one-time fallback for screens that mount without bootstrap data; concurrent
 * callers share the same in-flight promise.
 */
interface OrganizationsContextValue {
  organizations: Organization[];
  loaded: boolean;
  hydrate: (list: Organization[]) => void;
  ensureLoaded: () => Promise<void>;
  /** Remember a freshly typed organization for the rest of the session. */
  remember: (name: string) => void;
}
const OrganizationsContext = createContext<OrganizationsContextValue>({
  organizations: [],
  loaded: false,
  hydrate: () => {},
  ensureLoaded: async () => {},
  remember: () => {},
});
export const useOrganizations = () => useContext(OrganizationsContext);

/**
 * In-memory spare parts typed by the workshop.
 *
 * Delivered with the bootstrap payload exactly like organizations, so the
 * accessory suggestions never ask the Worker while the technician types. A part
 * typed during intake is cached immediately and persisted with one batched
 * POST; `ensureLoaded()` is the one-time fallback for screens without
 * bootstrap data.
 */
interface SparePartsContextValue {
  parts: SparePart[];
  loaded: boolean;
  hydrate: (parts: SparePart[]) => void;
  ensureLoaded: () => Promise<void>;
  /** Persist typed part names, optimistically cached. */
  remember: (names: string[]) => Promise<void>;
  /** Remove a part (administrator-only on the server). */
  forget: (id: string) => Promise<void>;
}
const SparePartsContext = createContext<SparePartsContextValue>({
  parts: [],
  loaded: false,
  hydrate: () => {},
  ensureLoaded: async () => {},
  remember: async () => {},
  forget: async () => {},
});
export const useSpareParts = () => useContext(SparePartsContext);

/**
 * Manual + background data refresh.
 *
 * Pages register their own loader (bootstrap in the app shell, SWR keyed reads
 * everywhere else); `refresh()` re-runs those loaders and revalidates every
 * cached `/api/*` read without a browser reload. A background timer repeats the
 * same work silently so stale rows do not linger.
 */
const BACKGROUND_REFRESH_MS = 120_000;
interface RefreshContextValue {
  refreshing: boolean;
  lastRefreshedAt: number | null;
  /** Resolves `false` when a registered loader failed. */
  refresh: () => Promise<boolean>;
  register: (handler: () => Promise<unknown>) => () => void;
}
const RefreshContext = createContext<RefreshContextValue>({
  refreshing: false,
  lastRefreshedAt: null,
  refresh: async () => true,
  register: () => () => {},
});
export const useRefresh = () => useContext(RefreshContext);

/** Keys that must not be revalidated by a background/manual refresh. */
function revalidatable(key: unknown) {
  return (
    typeof key === 'string' &&
    key.startsWith('/api/') &&
    !key.startsWith('/api/suggestions') &&
    !key.startsWith('/api/auth')
  );
}

function RefreshProvider({ children }: { children: ReactNode }) {
  const { mutate } = useSWRConfig();
  const handlers = useRef(new Set<() => Promise<unknown>>());
  const running = useRef(false);
  const lastRef = useRef<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const run = useCallback(
    async (silent = false): Promise<boolean> => {
      // A refresh is already running: its own result is reported.
      if (running.current) return true;
      running.current = true;
      if (!silent) setRefreshing(true);
      let ok = true;
      try {
        const results = await Promise.allSettled([...handlers.current].map((handler) => handler()));
        ok = results.every((result) => result.status === 'fulfilled');
        // Revalidate cached page reads (equipment lists, details drawers, …).
        // `populateCache: false` keeps the current data on screen while the
        // fresh copy is loading, instead of flashing an empty table.
        await mutate(revalidatable, undefined, {
          revalidate: true,
          populateCache: false,
        });
        lastRef.current = Date.now();
        setLastRefreshedAt(lastRef.current);
      } catch {
        ok = false;
      } finally {
        running.current = false;
        if (!silent) setRefreshing(false);
      }
      return ok;
    },
    [mutate],
  );
  useEffect(() => {
    const tick = () => {
      if (running.current) return;
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void run(true);
    };
    // Periodic background invalidation: cached data never stays stale for
    // longer than one interval while the tab is open.
    const timer = window.setInterval(tick, BACKGROUND_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!lastRef.current || Date.now() - lastRef.current < BACKGROUND_REFRESH_MS) return;
      tick();
    };
    const onOnline = () => tick();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [run]);
  const register = useCallback((handler: () => Promise<unknown>) => {
    handlers.current.add(handler);
    return () => {
      handlers.current.delete(handler);
    };
  }, []);
  const value = useMemo<RefreshContextValue>(
    () => ({ refreshing, lastRefreshedAt, refresh: () => run(false), register }),
    [refreshing, lastRefreshedAt, run, register],
  );
  return <RefreshContext.Provider value={value}>{children}</RefreshContext.Provider>;
}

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
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const organizationsLoaded = useRef(false);
  const organizationsRequest = useRef<Promise<void> | null>(null);
  const hydrateOrganizations = useCallback((list: Organization[]) => {
    setOrganizations(list);
    organizationsLoaded.current = true;
  }, []);
  const ensureOrganizations = useCallback(async () => {
    if (organizationsLoaded.current) return;
    if (!organizationsRequest.current)
      organizationsRequest.current = api<Organization[]>('/api/organizations')
        .then((list) => {
          setOrganizations(list);
          organizationsLoaded.current = true;
        })
        .catch(() => {
          /* The form still accepts a free-form organization name. */
        })
        .finally(() => {
          organizationsRequest.current = null;
        });
    await organizationsRequest.current;
  }, []);
  const rememberOrganization = useCallback((name: string) => {
    const trimmed = name.trim();
    if (trimmed.length < 2) return;
    setOrganizations((current) => {
      const key = normalizeSearch(trimmed);
      if (current.some((org) => normalizeSearch(org.name) === key)) return current;
      return [
        ...current,
        { id: 'local-' + key.replace(/\s+/g, '-'), name: trimmed, equipmentCount: 0 },
      ];
    });
  }, []);
  const organizationsValue = useMemo<OrganizationsContextValue>(
    () => ({
      organizations,
      loaded: organizationsLoaded.current,
      hydrate: hydrateOrganizations,
      ensureLoaded: ensureOrganizations,
      remember: rememberOrganization,
    }),
    [organizations, hydrateOrganizations, ensureOrganizations, rememberOrganization],
  );
  const [parts, setParts] = useState<SparePart[]>([]);
  const partsRef = useRef<SparePart[]>([]);
  const partsLoaded = useRef(false);
  const partsRequest = useRef<Promise<void> | null>(null);
  useEffect(() => {
    partsRef.current = parts;
  }, [parts]);
  const hydrateSpareParts = useCallback((items: SparePart[]) => {
    setParts(items);
    partsLoaded.current = true;
  }, []);
  const ensureSpareParts = useCallback(async () => {
    if (partsLoaded.current) return;
    if (!partsRequest.current)
      partsRequest.current = api<SparePart[]>('/api/spare-parts')
        .then((items) => {
          setParts(items);
          partsLoaded.current = true;
        })
        .catch(() => {
          /* Built-in suggestions still work; the next bootstrap re-syncs. */
        })
        .finally(() => {
          partsRequest.current = null;
        });
    await partsRequest.current;
  }, []);
  const rememberParts = useCallback(async (names: string[]) => {
    // Skip names the workspace already knows: a normal save then sends no
    // request at all, and only genuinely new parts reach the Worker.
    const fresh = newSpareParts(names, partsRef.current);
    if (!fresh.length) return;
    // Show the new suggestions at once - a workshop phone may answer slowly.
    setParts((current) => [
      ...current,
      ...fresh.map((name) => ({ id: 'local:' + sparePartKey(name), name, usageCount: 1 })),
    ]);
    try {
      const saved = await api<SparePart[]>('/api/spare-parts', {
        method: 'POST',
        body: JSON.stringify({ names: fresh }),
      });
      // Merge instead of replace: another part may have been typed while the
      // request was in flight, and it must not disappear.
      setParts((current) => mergeSpareParts(current, saved));
      partsLoaded.current = true;
    } catch {
      /* The cache keeps the typed values for this session; the server copy is
         refreshed by the next bootstrap / data refresh. */
    }
  }, []);
  const forgetSparePart = useCallback(async (id: string) => {
    const previous = partsRef.current;
    setParts(previous.filter((part) => part.id !== id));
    try {
      await api('/api/spare-parts/' + encodeURIComponent(id), { method: 'DELETE' });
    } catch (error) {
      setParts(previous);
      throw error;
    }
  }, []);
  const sparePartsValue = useMemo<SparePartsContextValue>(
    () => ({
      parts,
      loaded: partsLoaded.current,
      hydrate: hydrateSpareParts,
      ensureLoaded: ensureSpareParts,
      remember: rememberParts,
      forget: forgetSparePart,
    }),
    [parts, hydrateSpareParts, ensureSpareParts, rememberParts, forgetSparePart],
  );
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
    root.dataset.motion = preferences.motion;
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
  // Memoized so a toast (which re-renders this provider) does not wake every
  // settings control and table cell.
  const preferencesValue = useMemo<PreferencesContextValue>(
    () => ({ preferences, updatePreferences, resetPreferences, storageAvailable, hydrated }),
    [preferences, updatePreferences, resetPreferences, storageAvailable, hydrated],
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
      <PreferencesContext.Provider value={preferencesValue}>
        <RefreshProvider>
          <OrganizationsContext.Provider value={organizationsValue}>
            <SparePartsContext.Provider value={sparePartsValue}>
              <LocaleContext.Provider value={localeValue}>
                <ToastContext.Provider value={toast}>
                  <ImageViewerContext.Provider value={viewImage}>
                    {children}
                  </ImageViewerContext.Provider>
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
                        decoding="async"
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
            </SparePartsContext.Provider>
          </OrganizationsContext.Provider>
        </RefreshProvider>
      </PreferencesContext.Provider>
    </SWRConfig>
  );
}
