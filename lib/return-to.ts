import { TOPICS_ORIGIN, TOPICS_PATH } from './topics';

/** Accept internal paths, or reconstruct a return to the one fixed feed page. */
export function safeLoginDestination(value?: string | null) {
  if (!value || /[\\\u0000-\u0020\u007f]/.test(value) || value.length > 1200) return '/';
  if (value.startsWith(TOPICS_ORIGIN + TOPICS_PATH)) {
    const target = new URL(value);
    if (target.origin === TOPICS_ORIGIN && target.pathname === TOPICS_PATH)
      return TOPICS_ORIGIN + TOPICS_PATH + target.search;
    return '/';
  }
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  const internal = new URL(value, 'https://return.invalid');
  if (
    internal.origin !== 'https://return.invalid' ||
    internal.pathname.startsWith('//') ||
    /^\/login(?:\/|$)/i.test(internal.pathname) ||
    /^\/(?:%2f|%5c)/i.test(internal.pathname)
  )
    return '/';
  return internal.pathname + internal.search + internal.hash;
}
