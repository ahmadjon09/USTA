import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { NextResponse } from 'next/server';
import type { Repository } from './repository';
import type { User } from '@/lib/types';
import { isDemo, runtimeEnv } from './env';
import { assert } from './errors';
import {
  DEVELOPMENT_SESSION_COOKIE,
  LEGACY_SESSION_COOKIES,
  PRODUCTION_SESSION_COOKIE,
} from '@/lib/security-policy';
const PRODUCTION = process.env.NODE_ENV === 'production';
const COOKIE = PRODUCTION ? PRODUCTION_SESSION_COOKIE : DEVELOPMENT_SESSION_COOKIE;

/**
 * Demo and local development run inside the Arena live preview, an iframe on
 * another site. A `SameSite=lax` cookie set there is silently dropped, so the
 * login returns 200 but the next page load is anonymous and bounces back to
 * /login. Demo therefore uses `SameSite=None; Secure` (browsers accept Secure
 * cookies on https and on http://localhost). Production keeps `lax`.
 */
function sessionCookieAttributes(): { secure: boolean; sameSite: 'lax' | 'none' } {
  if (!PRODUCTION && isDemo()) return { secure: true, sameSite: 'none' };
  return { secure: PRODUCTION, sameSite: 'lax' };
}

/**
 * Expire the retired pre-v2 cookie names. They are never read, but leaving
 * them in the browser would keep a stale token around (and on a shared PC the
 * next person would carry it). `__Host-` cookies are only accepted - and only
 * removable - with `Secure`, even on a localhost dev server.
 */
function clearLegacyCookies(response: NextResponse) {
  for (const name of LEGACY_SESSION_COOKIES) {
    response.cookies.set(name, '', {
      httpOnly: true,
      secure: PRODUCTION || name.startsWith('__Host-'),
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
  }
}
export function parseCookies(header: string | null) {
  const result: Record<string, string> = {};
  for (const item of (header ?? '').split(';')) {
    const i = item.indexOf('=');
    if (i < 1) continue;
    try {
      result[item.slice(0, i).trim()] = decodeURIComponent(item.slice(i + 1));
    } catch {
      /* Ignore malformed cookie encodings rather than returning a 500. */
    }
  }
  return result;
}
function secret() {
  const value = runtimeEnv().AUTH_SECRET;
  assert(
    value && value.length >= 32,
    503,
    'AUTH_SECRET xavfsiz sozlanmagan',
    'AUTH_NOT_CONFIGURED',
  );
  return new TextEncoder().encode(value);
}
export function sixMonthsFrom(now: Date) {
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 6);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date;
}
export async function verifiedSessionId(request: Request): Promise<string | null> {
  const token = parseCookies(request.headers.get('cookie'))[COOKIE];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), {
      algorithms: ['HS256'],
      issuer: 'xolt',
      audience: 'xolt-web',
    });
    return typeof payload.jti === 'string' ? payload.jti : null;
  } catch {
    return null;
  }
}
export async function authenticatedUser(
  request: Request,
  repo: Repository,
  publicRoute = false,
): Promise<User | null> {
  const sid = await verifiedSessionId(request);
  if (sid) {
    const session = await repo.session(sid);
    if (session) return session.user;
  }
  if (
    isDemo() &&
    !publicRoute &&
    !parseCookies(request.headers.get('cookie')).xolt_demo_signedout
  ) {
    return repo.getUser('11111111-1111-4111-8111-111111111111');
  }
  return null;
}
export async function issueSession(user: User, repo: Repository) {
  const now = new Date(),
    expires = sixMonthsFrom(now),
    id = crypto.randomUUID();
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setJti(id)
    .setIssuer('xolt')
    .setAudience('xolt-web')
    .setIssuedAt()
    .setExpirationTime(Math.floor(expires.getTime() / 1000))
    .sign(secret());
  await repo.createSession(id, user.id, expires.toISOString());
  const response = NextResponse.json({ user });
  response.cookies.set(COOKIE, token, {
    httpOnly: true,
    ...sessionCookieAttributes(),
    path: '/',
    expires,
    maxAge: Math.floor((expires.getTime() - now.getTime()) / 1000),
  });
  response.cookies.delete('xolt_demo_signedout');
  clearLegacyCookies(response);
  return response;
}
export function signedOutResponse() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, '', {
    httpOnly: true,
    ...sessionCookieAttributes(),
    path: '/',
    maxAge: 0,
  });
  clearLegacyCookies(response);
  if (isDemo())
    response.cookies.set('xolt_demo_signedout', '1', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
  return response;
}
