/** Shared by the login page and form. Never interpret a return URL as a host. */
export function safeLoginDestination(value?: string | null) {
  if (
    !value?.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\u0000-\u0020\u007f]/.test(value) ||
    value.length > 1200
  )
    return '/';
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
