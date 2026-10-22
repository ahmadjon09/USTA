'use client';
import { useMemo, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';

const EVENT = 'xolt:locationchange';
let virtualSearch: string | null = null;
let virtualModalParent: string | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  window.dispatchEvent(new Event(EVENT));
}
function subscribe(callback: () => void) {
  const pop = () => {
    virtualSearch = null;
    callback();
  };
  window.addEventListener(EVENT, callback);
  window.addEventListener('popstate', pop);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener('popstate', pop);
  };
}
function snapshot() {
  return virtualSearch ?? window.location.search;
}

// Subscribe to our own event as well as native Back/Forward. This avoids depending
// on Next's private history state, server roundtrips, or iframe router timing.
export function useLocationParams() {
  const nextParams = useSearchParams();
  const serverSearch = nextParams.size ? '?' + nextParams.toString() : '';
  const search = useSyncExternalStore(subscribe, snapshot, () => serverSearch);
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function navigateUrl(
  relative: string,
  options: { replace?: boolean; modalParent?: string | null } = {},
) {
  const url = new URL(relative, window.location.href);
  if (url.origin !== window.location.origin)
    throw new Error('Only same-origin application navigation is allowed');
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  virtualSearch = null;
  virtualModalParent = options.modalParent ?? null;
  try {
    // Do not copy Next's internal __NA state; Next merges its own state itself.
    const state = {
      xoltModal: options.modalParent !== undefined && options.modalParent !== null,
      xoltModalParent: options.modalParent ?? null,
    };
    window.history[options.replace ? 'replaceState' : 'pushState'](
      state,
      '',
      url.pathname + url.search + url.hash,
    );
  } catch {
    // An opaque sandbox may prohibit History APIs. Keep this tab interactive.
    virtualSearch = url.search;
  }
  notify();
}

export function updateQuery(values: Record<string, string | null>, replace = true) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== '') url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  navigateUrl(url.pathname + url.search, { replace });
}

export function openUrlModal(name: string, id?: string) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  const alreadyOpen = url.searchParams.has('modal');
  let parent = url.pathname + url.search;
  try {
    if (alreadyOpen && window.history.state?.xoltModalParent)
      parent = window.history.state.xoltModalParent;
  } catch {
    if (alreadyOpen && virtualModalParent) parent = virtualModalParent;
  }
  if (alreadyOpen && !parent.includes('modal=')) {
    /* keep original parent */
  } else if (alreadyOpen) {
    const base = new URL(parent, window.location.href);
    base.searchParams.delete('modal');
    base.searchParams.delete('id');
    parent = base.pathname + base.search;
  }
  url.searchParams.set('modal', name);
  if (id) url.searchParams.set('id', id);
  else url.searchParams.delete('id');
  navigateUrl(url.pathname + url.search, { replace: alreadyOpen, modalParent: parent });
}

export function replaceUrlModal(name: string, id?: string) {
  const url = new URL(window.location.href);
  url.search = snapshot();
  url.searchParams.set('modal', name);
  if (id) url.searchParams.set('id', id);
  else url.searchParams.delete('id');
  let parent = virtualModalParent;
  try {
    parent = window.history.state?.xoltModalParent ?? parent;
  } catch {}
  navigateUrl(url.pathname + url.search, { replace: true, modalParent: parent });
}

export function closeUrlModal() {
  const url = new URL(window.location.href);
  url.search = snapshot();
  url.searchParams.delete('modal');
  url.searchParams.delete('id');
  const clean = url.pathname + url.search;
  let state: { xoltModal?: boolean; xoltModalParent?: string } | null = null;
  try {
    state = window.history.state;
  } catch {}
  const parent = state?.xoltModalParent ?? virtualModalParent;
  if (state?.xoltModal && parent && virtualSearch === null) {
    // Close visually at once; restore the actual history entry with Back.
    virtualSearch = new URL(parent, window.location.href).search;
    notify();
    try {
      window.history.back();
    } catch {
      navigateUrl(parent, { replace: true });
      return;
    }
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (new URLSearchParams(window.location.search).has('modal'))
        navigateUrl(parent, { replace: true });
      else {
        virtualSearch = null;
        notify();
      }
    }, 250);
  } else navigateUrl(parent ?? clean, { replace: true });
}
