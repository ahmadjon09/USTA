import { TOPICS_BACKEND, TOPICS_CONTEXT_HEADER, TOPICS_ORIGIN, TOPICS_UUID } from './topics';

/**
 * Production API allowlist. Hardcoded on purpose: `APP_ORIGIN` and the
 * workers.dev hostname must not be able to widen it. Local demo and tests
 * stay open to localhost / the Arena preview; production does not.
 */
export const PRODUCTION_ORIGINS = ['https://xolt.uz', 'https://www.xolt.uz'] as const;
export const PRODUCTION_HOSTS = ['xolt.uz', 'www.xolt.uz'] as const;
/**
 * The one third-party origin a page may fetch from: the on-device Uzbek voice
 * recognizer assets (`lib/client/tinyasr-store.ts`) — the model archive, the
 * WebAssembly engine and the Silero VAD it loads with. They are fetched once
 * (Settings, or the first microphone hold) and then live in the Cache API, so
 * later sessions are offline. `connect-src` only governs `fetch`, never script
 * execution: the wasm is instantiated under `'wasm-unsafe-eval'` (above) and
 * cannot become JavaScript. A test pins this constant to the assets' actual
 * origin so the two cannot drift apart.
 */
export const VOICE_MODEL_ORIGIN = 'https://raw.githubusercontent.com';

/**
 * The Content-Security-Policy set by the middleware on every response.
 * Production scripts need the per-request nonce (`strict-dynamic` makes
 * Next's own bundles trusted through it); the inline theme bootstrap in
 * `app/layout.tsx` carries the same nonce via the `x-nonce` request header.
 *
 * `'wasm-unsafe-eval'` is required by the on-device ASR workers: TinyASR
 * compiles its pinned WASM module, and the legacy fallback's ONNX Runtime
 * compiles `/asr/<version>/ort-wasm-*.wasm` (see `lib/asr-model.ts`). Browsers
 * refuse WebAssembly compilation without it. It is the narrow form of
 * `'unsafe-eval'` — it allows wasm compilation only, never string-to-JavaScript
 * evaluation. Dev already has `'unsafe-eval'`, which covers it.
 */
export function buildContentSecurityPolicy(nonce: string, dev: boolean) {
  return [
    "default-src 'self'",
    dev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://i.ibb.co",
    "font-src 'self' data:",
    `connect-src 'self' ${VOICE_MODEL_ORIGIN}${dev ? ' ws: wss:' : ' wss://xolt.uz wss://www.xolt.uz'}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    ...(!dev ? ["frame-ancestors 'none'", 'upgrade-insecure-requests'] : []),
  ].join('; ');
}
/**
 * Session cookie names carry an explicit version. Bumping the version is the
 * supported way to sign every browser out on deploy: the old names are no
 * longer read, requests that still carry them are treated as anonymous, and
 * the middleware/login/logout responses expire them. The user simply logs in
 * again and everything keeps working with the new name. v1 was the
 * unversioned pair below (`__Host-xolt_session` / `xolt_session`).
 */
export const SESSION_COOKIE_VERSION = 2;
export const PRODUCTION_SESSION_COOKIE = `__Host-xolt_session_v${SESSION_COOKIE_VERSION}`;
export const DEVELOPMENT_SESSION_COOKIE = `xolt_session_v${SESSION_COOKIE_VERSION}`;
/** Retired names, longest-lived last. They are cleared, never trusted. */
export const LEGACY_SESSION_COOKIES = [
  '__Host-xolt_session', // v1 production
  'xolt_session', // v1 local development / tests
] as const;

const PRODUCTION_ORIGIN_SET = new Set<string>(PRODUCTION_ORIGINS);
const PRODUCTION_HOST_SET = new Set<string>(PRODUCTION_HOSTS);

export type ApiDenyCode = 'FORBIDDEN_HOST' | 'CSRF' | 'UNAUTHENTICATED' | 'FORBIDDEN';

export interface ApiGate {
  ok: boolean;
  status: 403;
  message: string;
  code: ApiDenyCode;
}

const DENIED_HOST: ApiGate = {
  ok: false,
  status: 403,
  message: 'So‘rov manbasi ruxsat etilmagan',
  code: 'FORBIDDEN_HOST',
};
const DENIED_ORIGIN: ApiGate = {
  ok: false,
  status: 403,
  message: 'So‘rov manbasi ruxsat etilmagan',
  code: 'CSRF',
};
const MISSING_ORIGIN: ApiGate = {
  ok: false,
  status: 403,
  message: 'So‘rov manbasi topilmadi',
  code: 'CSRF',
};
const ALLOWED: ApiGate = { ok: true, status: 403, message: '', code: 'FORBIDDEN' };

export function normalizePath(pathname: string) {
  return pathname.replace(/\/+$/, '') || '/';
}

/** Customer QR page only. Staff APIs are not public. */
export function isClientPageApi(pathname: string, method: string) {
  if (method.toUpperCase() !== 'GET') return false;
  return /^\/api\/public\/[a-zA-Z0-9_-]{32}(?:\/(?:photo|avatar))?$/.test(normalizePath(pathname));
}

/**
 * Login and logout stay reachable without a session - otherwise nobody can
 * sign in, and a dead session cannot clear its cookie. They are still
 * origin-locked. Everything else except the client page requires a session.
 */
export function isAuthEntryApi(pathname: string, method: string) {
  if (method.toUpperCase() !== 'POST') return false;
  const path = normalizePath(pathname);
  return path === '/api/auth/login' || path === '/api/auth/logout';
}

export function isPublicApi(pathname: string, method: string) {
  const verb = method.toUpperCase();
  const path = normalizePath(pathname);
  // Preflight carries no session cookie. Origin is still required below.
  if (verb === 'OPTIONS' && path.startsWith('/api/')) return true;
  return (
    (verb === 'POST' && path === '/api/telegram/forum') ||
    isClientPageApi(path, verb) ||
    isAuthEntryApi(path, verb)
  );
}

export function requestHosts(request: {
  url: string;
  headers: { get(name: string): string | null };
}) {
  const hosts = new Set<string>();
  const header = request.headers.get('host');
  if (header) {
    const host = header.split(',')[0]?.trim().split(':')[0]?.toLowerCase();
    if (host) hosts.add(host);
  }
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    if (hostname) hosts.add(hostname);
  } catch {
    /* Ignore a malformed URL and fail closed in production. */
  }
  return [...hosts];
}

/** Canonical `scheme://host[:port]`, or empty when the value is not an origin. */
export function originKey(value: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.protocol.toLowerCase() + '//' + url.host.toLowerCase();
  } catch {
    return '';
  }
}

export function parseConfiguredOrigins(value: string | undefined) {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(item) ? item : 'https://' + item))
    .map(originKey)
    .filter(Boolean);
}

function devOriginAllowed(origin: string, extraOrigins: readonly string[]) {
  const key = originKey(origin);
  if (!key) return false;
  if (PRODUCTION_ORIGIN_SET.has(key)) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.e2b.app'))
  )
    return true;
  return extraOrigins.some((allowed) => originKey(allowed) === key);
}

export function originAllowed(origin: string, extraOrigins: readonly string[] = []) {
  if (process.env.NODE_ENV === 'production') return PRODUCTION_ORIGIN_SET.has(originKey(origin));
  return devOriginAllowed(origin, extraOrigins);
}

type ApiRequest = { url: string; method: string; headers: { get(name: string): string | null } };
const feedApiHost = new URL(TOPICS_BACKEND).hostname;
const feedRequestHeaders = new Set(['content-type', TOPICS_CONTEXT_HEADER]);

/** A separate frontend origin, not an additional API host or general-purpose client. */
function topicsApiAllowed(request: ApiRequest) {
  if (request.headers.get('origin') !== TOPICS_ORIGIN) return false;
  const hosts = requestHosts(request);
  if (!hosts.length || hosts.some((host) => host !== feedApiHost)) return false;
  const path = normalizePath(new URL(request.url).pathname);
  const preflight = request.method.toUpperCase() === 'OPTIONS';
  const method = (
    preflight ? request.headers.get('access-control-request-method') : request.method
  )?.toUpperCase();
  if (preflight) {
    const headers = request.headers.get('access-control-request-headers');
    if (headers?.split(',').some((header) => !feedRequestHeaders.has(header.trim().toLowerCase())))
      return false;
  }
  if (method === 'GET') {
    return (
      ['/api/topics', '/api/topics/organizations', '/api/topics/messages'].includes(path) ||
      (path.startsWith('/api/images/') && TOPICS_UUID.test(path.slice('/api/images/'.length)))
    );
  }
  if (method === 'POST' && ['/api/topics/read', '/api/uploads', '/api/auth/logout'].includes(path))
    return true;
  const device = path.match(/^\/api\/topics\/devices\/([^/]+)(\/contract)?$/);
  return (
    !!device &&
    TOPICS_UUID.test(device[1]) &&
    (method === 'PATCH' || (method === 'POST' && !device[2]))
  );
}

/**
 * Header sent by the first-party Ustaxona mobile app on every API call.
 * React Native sends no `Origin`, so without this the gate below would 403
 * every mobile mutation ('So‘rov manbasi topilmadi'). This is not an auth
 * bypass: protected endpoints still require a session, and browsers always
 * send Origin on mutations and cannot add this header cross-site (a custom
 * header forces a preflight, which the allowlist rejects; form posts cannot
 * add headers at all). It only stops the gate from rejecting our own app.
 */
export const USTA_APP_HEADER = 'x-usta-app';
const USTA_APP_HEADER_VALUE = '1';

function isNativeAppRequest(request: ApiRequest) {
  return request.headers.get(USTA_APP_HEADER) === USTA_APP_HEADER_VALUE;
}

/**
 * Keep API hosts closed and allow the feed only on its enumerated calls.
 * Same-origin GET often omits `Origin` (images, SWR); mutations and any
 * request that names an origin must match the allowlist. A present
 * `Sec-Fetch-Site: cross-site` is rejected even when the caller spoofs nothing
 * else a browser would refuse to spoof.
 */
export function gateApiRequest(request: ApiRequest, extraOrigins: readonly string[] = []): ApiGate {
  const production = process.env.NODE_ENV === 'production';
  const extras = production ? [] : extraOrigins;
  if (production) {
    const hosts = requestHosts(request);
    if (hosts.length === 0 || hosts.some((host) => !PRODUCTION_HOST_SET.has(host)))
      return DENIED_HOST;
  }
  const origin = request.headers.get('origin');
  const method = request.method.toUpperCase();
  const needsOrigin = method !== 'GET' && method !== 'HEAD';
  const feed = origin === TOPICS_ORIGIN;
  if (origin) {
    if (feed ? !topicsApiAllowed(request) : !originAllowed(origin, extras)) return DENIED_ORIGIN;
  } else if (
    needsOrigin &&
    !isNativeAppRequest(request) &&
    !(method === 'POST' && normalizePath(new URL(request.url).pathname) === '/api/telegram/forum') &&
    // Some browsers omit Origin on same-origin POSTs (seen in the demo preview),
    // but still send Sec-Fetch-Site. Only a same-origin page can produce that,
    // so accept it in dev/demo. Production keeps requiring Origin.
    !(!production && request.headers.get('sec-fetch-site') === 'same-origin')
  )
    return MISSING_ORIGIN;
  const site = request.headers.get('sec-fetch-site');
  if (site === 'cross-site') return DENIED_ORIGIN;
  if (production && site === 'same-site' && !feed) {
    if (!origin || !PRODUCTION_ORIGIN_SET.has(originKey(origin))) return DENIED_ORIGIN;
  }
  return ALLOWED;
}

export function allowedCorsOrigin(request: ApiRequest, extraOrigins: readonly string[] = []) {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  if (origin === TOPICS_ORIGIN)
    return gateApiRequest(request, extraOrigins).ok ? TOPICS_ORIGIN : null;
  return originAllowed(origin, extraOrigins) ? originKey(origin) : null;
}
