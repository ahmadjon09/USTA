import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEVELOPMENT_SESSION_COOKIE,
  LEGACY_SESSION_COOKIES,
  PRODUCTION_SESSION_COOKIE,
  SESSION_COOKIE_VERSION,
} from '@/lib/security-policy';

const secret = 'test-only-secret-at-least-thirty-two-characters';
const user = { id: 'user-1', workspaceId: 'ws-1' } as never;

/** Load `auth.ts` fresh so its module-level cookie name follows NODE_ENV. */
async function authFor(nodeEnv: 'production' | 'test') {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('AUTH_SECRET', secret);
  return import('@/lib/server/auth');
}

function repo() {
  return { createSession: vi.fn().mockResolvedValue(undefined) };
}

function cookieHeaders(response: Response) {
  return response.headers.getSetCookie();
}

function cookieNamed(headers: string[], name: string) {
  return headers.find((header) => header.startsWith(name + '='));
}

function expectExpired(headers: string[], name: string) {
  const header = cookieNamed(headers, name);
  expect(header, name + ' must be cleared').toBeDefined();
  // Next serializes a deletion as Max-Age=0 (plus a 1970 Expires on some paths).
  expect(header).toMatch(/Max-Age=0/i);
  expect(header).toMatch(/Path=\//i);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('session cookie rotation', () => {
  it('uses versioned names that differ from every retired name', () => {
    expect(SESSION_COOKIE_VERSION).toBeGreaterThan(1);
    expect(PRODUCTION_SESSION_COOKIE).toBe('__Host-xolt_session_v' + SESSION_COOKIE_VERSION);
    expect(DEVELOPMENT_SESSION_COOKIE).toBe('xolt_session_v' + SESSION_COOKIE_VERSION);
    for (const legacy of LEGACY_SESSION_COOKIES) {
      expect(legacy).not.toBe(PRODUCTION_SESSION_COOKIE);
      expect(legacy).not.toBe(DEVELOPMENT_SESSION_COOKIE);
    }
  });

  it('logs in with the new production cookie and clears the retired names', async () => {
    const auth = await authFor('production');
    const response = await auth.issueSession(user, repo() as never);
    const headers = cookieHeaders(response);
    const session = cookieNamed(headers, PRODUCTION_SESSION_COOKIE);
    expect(session).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=lax/i);
    expect(session).toMatch(/Path=\//i);
    expect(cookieNamed(headers, DEVELOPMENT_SESSION_COOKIE)).toBeUndefined();
    for (const legacy of LEGACY_SESSION_COOKIES) expectExpired(headers, legacy);
  });

  it('logs in with the development cookie name outside production', async () => {
    const auth = await authFor('test');
    const response = await auth.issueSession(user, repo() as never);
    const headers = cookieHeaders(response);
    expect(cookieNamed(headers, DEVELOPMENT_SESSION_COOKIE)).toBeDefined();
    expect(cookieNamed(headers, PRODUCTION_SESSION_COOKIE)).toBeUndefined();
    for (const legacy of LEGACY_SESSION_COOKIES) expectExpired(headers, legacy);
  });

  it('logs out by clearing the current cookie and every retired name', async () => {
    for (const env of ['production', 'test'] as const) {
      const auth = await authFor(env);
      const current = env === 'production' ? PRODUCTION_SESSION_COOKIE : DEVELOPMENT_SESSION_COOKIE;
      const headers = cookieHeaders(auth.signedOutResponse());
      expectExpired(headers, current);
      for (const legacy of LEGACY_SESSION_COOKIES) expectExpired(headers, legacy);
    }
  });
});
