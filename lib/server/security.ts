import 'server-only';
import { TOPICS_CONTEXT_HEADER, TOPICS_ORIGIN } from '@/lib/topics';
import { VOICE_DISTRICT_HEADER } from '@/lib/voice-assistant';
import { assert, AppError } from './errors';
import { runtimeEnv } from './env';
import { allowedCorsOrigin, gateApiRequest, parseConfiguredOrigins } from '@/lib/security-policy';

function devOrigins() {
  // Production ignores this list. APP_ORIGIN can no longer add workers.dev
  // or any other host to the live allowlist.
  if (process.env.NODE_ENV === 'production') return [];
  return parseConfiguredOrigins(runtimeEnv().APP_ORIGIN);
}

/** Host, origin and fetch-site gate for every API method, including GET. */
export function checkOrigin(request: Request) {
  const gate = gateApiRequest(request, devOrigins());
  if (!gate.ok) throw new AppError(gate.status, gate.message, gate.code);
}

/** Reflect only an allowlisted origin. Never `*`, never a caller-supplied host. */
export function applyCors(request: Request, response: Response) {
  const origin = allowedCorsOrigin(request, devOrigins());
  if (!origin) return;
  response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  if (request.method === 'OPTIONS') {
    response.headers.set(
      'Access-Control-Allow-Methods',
      origin === TOPICS_ORIGIN
        ? request.headers.get('access-control-request-method')!
        : 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
    );
    response.headers.set(
      'Access-Control-Allow-Headers',
      origin === TOPICS_ORIGIN
        ? `Content-Type, ${TOPICS_CONTEXT_HEADER}`
        : // The district header lets a spoken institution resolve against the
          // area already chosen in the intake form.
          `Content-Type, Cache-Control, ${VOICE_DISTRICT_HEADER}`,
    );
    response.headers.set('Access-Control-Max-Age', '600');
  }
  if (request.method === 'OPTIONS' && origin === TOPICS_ORIGIN) {
    response.headers.append(
      'Vary',
      'Access-Control-Request-Method, Access-Control-Request-Headers',
    );
  }
  const vary = response.headers.get('Vary');
  if (!vary) response.headers.set('Vary', 'Origin');
  else if (
    !vary
      .toLowerCase()
      .split(',')
      .some((part) => part.trim() === 'origin')
  )
    response.headers.set('Vary', vary + ', Origin');
}
export async function readBounded(request: Request | Response, limit: number) {
  const length = Number(request.headers.get('content-length') ?? 0);
  assert(length <= limit, 413, 'Fayl yoki so‘rov juda katta');
  const reader = request.body?.getReader();
  assert(reader, 400, 'So‘rov bo‘sh');
  let size = 0;
  const parts: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new AppError(413, 'Fayl yoki so‘rov juda katta');
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}
export async function readJson(request: Request): Promise<unknown> {
  assert(
    request.headers.get('content-type')?.includes('application/json'),
    415,
    'JSON format kerak',
  );
  try {
    return JSON.parse(new TextDecoder().decode(await readBounded(request, 16384)));
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(400, 'JSON noto‘g‘ri');
  }
}
const buckets = new Map<string, { count: number; until: number }>();
export async function rateLimit(
  request: Request,
  kind: 'AUTH_LIMITER' | 'UPLOAD_LIMITER' | 'PUBLIC_LIMITER',
  suffix = '',
) {
  const env = runtimeEnv();
  const ip =
    request.headers.get('cf-connecting-ip') ??
    (process.env.NODE_ENV !== 'production'
      ? (request.headers.get('x-forwarded-for') ?? 'local')
      : 'unknown');
  const hashed = Buffer.from(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(suffix.startsWith('account:') ? suffix : ip + ':' + suffix),
    ),
  ).toString('hex');
  const key = kind + ':' + hashed;
  const limit = kind === 'AUTH_LIMITER' ? 8 : kind === 'UPLOAD_LIMITER' ? 20 : 120;
  let success = false;
  if (env[kind]) {
    // Workers rate-limit binding: free, per-location, best effort. In production
    // a missing binding fails closed instead of silently allowing everything.
    success = (await env[kind]!.limit({ key })).success;
  } else {
    assert(process.env.NODE_ENV !== 'production', 503, 'Rate limiter sozlanmagan');
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now > b.until) {
      b = { count: 0, until: now + 60000 };
      buckets.set(key, b);
    }
    success = ++b.count <= limit;
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) if (v.until < now) buckets.delete(k);
    }
  }
  assert(success, 429, 'Juda ko‘p so‘rov. Bir daqiqadan so‘ng urinib ko‘ring.', 'RATE_LIMITED');
}
export function safeImgbbUrl(value: string) {
  try {
    const u = new URL(value);
    return (
      u.protocol === 'https:' &&
      u.hostname === 'i.ibb.co' &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      u.pathname.length > 1
    );
  } catch {
    return false;
  }
}
