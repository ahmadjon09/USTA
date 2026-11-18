import { useEffect, useSyncExternalStore, useState } from 'react';
import { TOPICS_CONTEXT_HEADER, topicDevicePath, type TopicDevice } from '@/lib/topics';

export class ApiFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export const TOPIC_SESSION_CHANGED = 'topics-session-changed';
export async function requestTopics<T>(
  path: string,
  viewer?: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (viewer) headers.set(TOPICS_CONTEXT_HEADER, viewer);
  if (typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = window.setTimeout(cancel, 18_000);
  try {
    // Only same-origin relative /api calls, with the existing HttpOnly cookie.
    const response = await fetch(path, {
      ...options,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      mode: 'same-origin',
      redirect: 'error',
      signal: abort.signal,
    });
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new ApiFailure(
        'Server javobini o‘qib bo‘lmadi. Ilovani alohida oynada ochib ko‘ring.',
        response.status,
      );
    const body = await response.json();
    if (!response.ok) {
      if (body.code === 'UNAUTHENTICATED' || body.code === 'SESSION_CHANGED')
        window.dispatchEvent(new Event(TOPIC_SESSION_CHANGED));
      throw new ApiFailure(body.error ?? 'So‘rov bajarilmadi.', response.status, body.code);
    }
    return body as T;
  } catch (error) {
    if (error instanceof ApiFailure || options.signal?.aborted) throw error;
    throw new ApiFailure(
      abort.signal.aborted
        ? 'Ulanish vaqti tugadi. Qayta urinib ko‘ring.'
        : 'Internet aloqasini tekshiring va qayta urinib ko‘ring.',
      0,
    );
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener('abort', cancel);
  }
}

interface Snapshot<T = unknown> {
  value?: T;
  error?: ApiFailure;
  pending: boolean;
  at: number;
  epoch: number;
}
const EMPTY: Snapshot = { pending: false, at: 0, epoch: -1 };
const FRESH_MS = 20_000;
const CAPACITY = 40;
const values = new Map<string, Snapshot>();
const requests = new Map<string, { controller: AbortController; epoch: number }>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const keyOf = (path: string, viewer?: string) => `${viewer ?? ''}|${path}`;
export function clearTopicsCache() {
  for (const { controller } of requests.values()) controller.abort();
  requests.clear();
  values.clear();
  emit();
}

function put(key: string, snapshot: Snapshot) {
  values.delete(key);
  values.set(key, snapshot);
  while (values.size > CAPACITY) values.delete(values.keys().next().value!);
  emit();
}

export function cachedDevice(viewer: string, id: string) {
  return values.get(keyOf(topicDevicePath(id), viewer))?.value as TopicDevice | undefined;
}

export function cacheDevice(viewer: string, item: TopicDevice) {
  if ((cachedDevice(viewer, item.id)?.version ?? 0) > item.version) return;
  put(keyOf(topicDevicePath(item.id), viewer), {
    value: item,
    pending: false,
    at: Date.now(),
    epoch: -1,
  });
}

function load(key: string, path: string, viewer: string | undefined, epoch: number) {
  const last = values.get(key) ?? EMPTY;
  if (last.value && !last.error && last.epoch >= epoch && Date.now() - last.at < FRESH_MS) return;
  const running = requests.get(key);
  if (running?.epoch === epoch || (!navigator.onLine && last.value)) return;
  running?.controller.abort();
  const active = { controller: new AbortController(), epoch };
  requests.set(key, active);
  put(key, { ...last, error: undefined, pending: true });
  void requestTopics(path, viewer, { signal: active.controller.signal })
    .then(
      (value) => {
        if (requests.get(key) === active)
          put(key, { value, pending: false, at: Date.now(), epoch });
      },
      (error: ApiFailure) => {
        if (requests.get(key) === active) put(key, { ...last, error, pending: false });
      },
    )
    .finally(() => {
      if (requests.get(key) === active) requests.delete(key);
    });
}

/** Bounded tab-memory SWR. Data isn't readable cross-session from disk, and
 * active requests are cancelled when the shared staff session changes. */
export function useResource<T>(
  path: string | null,
  viewer: string | undefined,
  epoch: number,
): Snapshot<T> {
  const key = path ? keyOf(path, viewer) : null;
  const snapshot = useSyncExternalStore(subscribe, () =>
    key ? (values.get(key) ?? EMPTY) : EMPTY,
  ) as Snapshot<T>;
  useEffect(() => {
    if (key && path) load(key, path, viewer, epoch);
  }, [key, path, viewer, epoch]);
  return snapshot;
}

export function useDebounce(value: string, delay = 240) {
  const [query, setQuery] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(value.trim()), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return query;
}
