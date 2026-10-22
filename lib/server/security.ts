import 'server-only';
import { assert, AppError } from './errors';
import { runtimeEnv, type RuntimeEnv } from './env';
export function checkOrigin(request: Request) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.get('origin');
  assert(origin, 403, 'So‘rov manbasi topilmadi', 'CSRF');
  const env = runtimeEnv();
  const expected = env.APP_ORIGIN;
  if (process.env.NODE_ENV === 'production') {
    assert(
      expected && /^https:\/\//.test(expected),
      503,
      'APP_ORIGIN HTTPS manzil bilan sozlanishi kerak',
    );
    assert(origin === new URL(expected).origin, 403, 'So‘rov manbasi ruxsat etilmagan', 'CSRF');
  } else {
    let host = '';
    try {
      host = new URL(origin).hostname;
    } catch {}
    assert(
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
  if (env[kind]) success = (await env[kind]!.limit({ key })).success;
  else if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    const result = await fetch(env.UPSTASH_REDIS_REST_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([
        'EVAL',
        "local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('EXPIRE',KEYS[1],60) end;return n",
        '1',
        key,
      ]),
      signal: AbortSignal.timeout(3000),
    });
    assert(result.ok, 503, 'Himoya xizmati vaqtincha ishlamayapti');
    const data = (await result.json()) as { result?: number };
    assert(typeof data.result === 'number', 503, 'Himoya xizmati vaqtincha ishlamayapti');
    success = data.result <= limit;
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
