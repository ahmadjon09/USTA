'use client';
import { useEffect } from 'react';
import { applyDevicePerf } from '@/lib/client/perf';
interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
let installEvent: InstallEvent | null = null;
export async function installApp() {
  if (!installEvent) return false;
  await installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  return true;
}
export function PWARegistration() {
  useEffect(() => {
    // Label low-end phones once (CSS then skips blur/animation and flattens
    // shadows) and mark an installed/standalone window for native-style CSS.
    applyDevicePerf();
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const syncStandalone = () =>
      (document.documentElement.dataset.standalone = displayMode.matches ? 'true' : 'false');
    displayMode.addEventListener?.('change', syncStandalone);
    const listener = (e: Event) => {
      e.preventDefault();
      installEvent = e as InstallEvent;
    };
    window.addEventListener('beforeinstallprompt', listener);
    try {
      if ('serviceWorker' in navigator) {
        if (process.env.NODE_ENV === 'production')
          navigator.serviceWorker
            .register('/sw.js', { scope: '/', updateViaCache: 'none' })
            .catch(() => {});
        else {
          // A previous production preview must not serve obsolete JS into next dev.
          navigator.serviceWorker
            .getRegistrations()
            .then((registrations) =>
              Promise.all(
                registrations
                  .filter(
                    (registration) =>
                      registration.active?.scriptURL === new URL('/sw.js', location.href).href,
                  )
                  .map((registration) => registration.unregister()),
              ),
            )
            .catch(() => {});
          if ('caches' in window)
            caches
              .keys()
              .then((keys) =>
                Promise.all(
                  keys
                    .filter(
                      (key) =>
                        key.startsWith('ustaxona-') ||
                        key.startsWith('xolt-') ||
                        key.startsWith('ustax-'),
                    )
                    .map((key) => caches.delete(key)),
                ),
              )
              .catch(() => {});
        }
      }
    } catch {
      /* Restricted iframe: PWA capabilities are optional. */
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', listener);
      displayMode.removeEventListener?.('change', syncStandalone);
    };
  }, []);
  return null;
}
