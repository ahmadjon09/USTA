import { TOPICS_BACKEND, TOPICS_ORIGIN, TOPICS_UUID } from '@/lib/topics';

export const dedicatedFeed = () => location.origin === TOPICS_ORIGIN;
export const backendUrl = (path: string) => (dedicatedFeed() ? TOPICS_BACKEND + path : path);

/** API images stay session-bound. Public imgbb and demo assets need no CORS headers. */
export function photoSource(url: string) {
  const prefix = '/api/images/';
  if (url.startsWith(prefix) && TOPICS_UUID.test(url.slice(prefix.length))) {
    return {
      src: backendUrl(url),
      crossOrigin: dedicatedFeed() ? ('use-credentials' as const) : undefined,
    };
  }
  if (/^\/topics\/demo\/[a-z]+\.webp$/.test(url) || /^https:\/\/i\.ibb\.co\//.test(url))
    return { src: url };
  return null;
}
