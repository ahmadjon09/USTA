// Storage/cookies can be denied in embedded previews, private mode, or full disks.
// Preferences still work for this tab; failures must never tear down the app.
const fallback = new Map<string, string>();
const unsaved = new Set<string>();
export function readLocal(key: string): string | null {
  if (typeof window === 'undefined') return null;
  if (unsaved.has(key)) return fallback.get(key) ?? null;
  try {
    return window.localStorage.getItem(key) ?? fallback.get(key) ?? null;
  } catch {
    return fallback.get(key) ?? null;
  }
}
export function writeLocal(key: string, value: string): boolean {
  if (typeof window === 'undefined') return false;
  fallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
    unsaved.delete(key);
    return true;
  } catch {
    unsaved.add(key);
    return false;
  }
}
export function localStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const key = '__xolt_storage_check__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
export function setLocaleCookie(locale: string) {
  try {
    document.cookie = `xolt_locale=${locale};Path=/;Max-Age=31536000;SameSite=Lax`;
  } catch {
    /* Sandboxed frames may deny cookies; locale is still kept in memory. */
  }
}
