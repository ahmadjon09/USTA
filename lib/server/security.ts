import 'server-only';
import { assert, AppError } from './errors';
import { runtimeEnv, type RuntimeEnv } from './env';
export function checkOrigin(request: Request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.get('origin');
  assert(origin, 403, 'So‘rov manbasi topilmadi', 'CSRF');
  const env = runtimeEnv();
  // APP_ORIGIN may list more than one origin (custom domain plus workers.dev),
  // separated by commas. Compare against every entry; a comma-joined string is
  // not a valid origin and used to reject every mutation in production.
  const allowed = (env.APP_ORIGIN ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    // Accept `xolt.uz` as shorthand for `https://xolt.uz`; the scheme is
    // required to compare origins, and production only allows HTTPS.
    .map((value) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : 'https://' + value));
  const expected = allowed[0];
  if (process.env.NODE_ENV === 'production') {
    assert(
      allowed.length > 0 && allowed.every((value) => /^https:\/\//.test(value)),
      503,
      'APP_ORIGIN HTTPS manzil bilan sozlanishi kerak',
    );
    const permitted = allowed.some((value) => {
      try {
        return origin === new URL(value).origin;
      } catch {
        return false;
      }
    });
    assert(permitted, 403, 'So‘rov manbasi ruxsat etilmagan', 'CSRF');
  } else {
    let host = '';
    try {
      host = new URL(origin).hostname;
    } catch {}
    assert(
      allowed.includes(origin) ||
        origin === expected ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.e2b.app'),
      403,
      'So‘rov manbasi ruxsat etilmagan',
      'CSRF',
    );
  }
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
