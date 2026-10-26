import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { NextResponse } from 'next/server';
import type { Repository } from './repository';
import type { User } from '@/lib/types';
import { isDemo, runtimeEnv } from './env';
import { assert } from './errors';
import { PRODUCTION_SESSION_COOKIE } from '@/lib/security-policy';
const COOKIE = process.env.NODE_ENV === 'production' ? PRODUCTION_SESSION_COOKIE : 'xolt_session';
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
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    expires,
    maxAge: Math.floor((expires.getTime() - now.getTime()) / 1000),
  });
  response.cookies.delete('xolt_demo_signedout');
  return response;
}
export function signedOutResponse() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(COOKIE, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  if (isDemo())
    response.cookies.set('xolt_demo_signedout', '1', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
  return response;
}
