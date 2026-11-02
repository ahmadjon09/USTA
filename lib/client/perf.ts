'use client';

/**
 * Small helper that labels the device so CSS can stay lean on old phones.
 *
 * Nothing here changes behaviour or hides data: it only turns off cosmetic
 * animation, blur and large shadows that cost the most on low-end GPUs. The
 * decision is made once per page load, before the first interaction.
 */
type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean; effectiveType?: string };
  standalone?: boolean;
};

export function isLowEndDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const navigatorWithHints = navigator as NavigatorWithHints;
  const memory = navigatorWithHints.deviceMemory;
  const cores = navigatorWithHints.hardwareConcurrency ?? 8;
  const connection = navigatorWithHints.connection;
  // Device Memory is Chromium-only; Safari phones do not expose it. So the
  // tier needs either a clear memory signal, a small core count, or a slow
  // network. A current iPhone reports no memory and 4-6 cores, which stays
  // "high"; a 2 GB Android reports memory=2 and drops to "low".
  const lowMemory = typeof memory === 'number' && memory > 0 && memory <= 3;
  const lowCores = typeof memory === 'number' ? cores <= 4 : cores <= 2;
  return (
    lowMemory ||
    lowCores ||
    connection?.saveData === true ||
    connection?.effectiveType === '2g' ||
    connection?.effectiveType === 'slow-2g'
  );
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const navigatorWithHints = navigator as NavigatorWithHints;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    navigatorWithHints.standalone === true
  );
}

/** Publish the device tier on `<html>` so global CSS can respond. */
export function applyDevicePerf() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.perf = isLowEndDevice() ? 'low' : 'high';
  root.dataset.standalone = isStandalone() ? 'true' : 'false';
}
