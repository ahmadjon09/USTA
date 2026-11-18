import { useLayoutEffect, useRef, useState } from 'react';

// Navigation state is per tab, and never persists across a staff session change.
// Bound the number of remembered views; an evicted view still gets its data
// immediately if its REST snapshot is in the separate resource cache.
const states = new Map<string, unknown>();
const capacity = 24;

export function clearViewState() {
  states.clear();
}

export function rememberView(key: string, value: unknown) {
  states.delete(key);
  states.set(key, value);
  if (states.size > capacity) states.delete(states.keys().next().value!);
}

export function rememberedView<T>(key: string, fallback: T): T {
  return (states.get(key) as T | undefined) ?? fallback;
}

/** The calling pane is keyed by its route. Restore it on Back/Forward. */
export function useViewState<T>(key: string, initial: T) {
  const [value, setValue] = useState(() => rememberedView(key, initial));
  useLayoutEffect(() => rememberView(key, value), [key, value]);
  return [value, setValue] as const;
}

export function useListScroll(key: string, ready: boolean, visible = true) {
  const ref = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  useLayoutEffect(() => {
    if (!ready || !visible || initialized.current || !ref.current?.clientHeight) return;
    ref.current.scrollTop = rememberedView(key, 0);
    initialized.current = true;
  }, [key, ready, visible]);
  return {
    ref,
    onScroll: () => {
      if (ref.current?.clientHeight) rememberView(key, ref.current.scrollTop);
    },
  };
}
