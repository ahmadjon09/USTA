import { afterEach, describe, expect, it } from 'vitest';
import { checkOrigin, safeImgbbUrl } from '@/lib/server/security';
import { gateApiRequest, isPublicApi } from '@/lib/security-policy';

// `process.env.NODE_ENV` is typed read-only by @types/node; this test needs to
// flip it to exercise the production branch of the origin check.
const env = process.env as Record<string, string | undefined>;

// Production no longer honours APP_ORIGIN. workers.dev cannot be added back
// through configuration; only https://xolt.uz and https://www.xolt.uz are live.
const previous = { nodeEnv: env.NODE_ENV, appOrigin: env.APP_ORIGIN };
function request(origin: string, method = 'POST', url = 'https://xolt.uz/api/equipment') {
  return new Request(url, { method, headers: { Origin: origin } });
}
afterEach(() => {
  if (previous.nodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = previous.nodeEnv;
  if (previous.appOrigin === undefined) delete env.APP_ORIGIN;
  else env.APP_ORIGIN = previous.appOrigin;
});
describe('origin checks in production', () => {
  const production = (appOrigin?: string) => {
    env.NODE_ENV = 'production';
    if (appOrigin === undefined) delete env.APP_ORIGIN;
    else env.APP_ORIGIN = appOrigin;
  };
  it('allows only xolt.uz and www.xolt.uz, ignoring APP_ORIGIN', () => {
    production('https://xolt.uz,https://xolt.youtobe83a61a.workers.dev');
    expect(() => checkOrigin(request('https://xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('https://www.xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('https://xolt.youtobe83a61a.workers.dev'))).toThrow();
  });
  it('rejects http and lookalike hosts', () => {
    production('xolt.uz');
    expect(() => checkOrigin(request('https://xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('http://xolt.uz'))).toThrow();
    expect(() => checkOrigin(request('https://xolt.uz.evil.example'))).toThrow();
    expect(() => checkOrigin(request('https://notxolt.uz'))).toThrow();
  });
  it('rejects other origins and missing origins on mutations', () => {
    production();
    expect(() => checkOrigin(request('https://evil.example'))).toThrow();
    expect(() =>
      checkOrigin(new Request('https://xolt.uz/api/equipment', { method: 'POST' })),
    ).toThrow();
  });
  // The native mobile app sends no Origin (React Native never adds one), so
  // its mutations carried the x-usta-app marker instead. Without the marker
  // the request above stays rejected; with it, only the missing-origin
  // rejection is lifted - a foreign Origin is still refused.
  it('allows origin-less mutations only from the marked native app', () => {
    production();
    const fromApp = (headers: Record<string, string>) =>
      new Request('https://xolt.uz/api/equipment', { method: 'POST', headers });
    expect(() => checkOrigin(fromApp({ 'x-usta-app': '1' }))).not.toThrow();
    expect(() => checkOrigin(fromApp({ 'x-usta-app': 'android' }))).toThrow();
    expect(() => checkOrigin(fromApp({ 'x-usta-app': '1', Origin: 'https://evil.example' }))).toThrow();
    expect(() => checkOrigin(fromApp({ 'x-usta-app': '1', 'sec-fetch-site': 'cross-site' }))).toThrow();
  });
  it('allows a same-origin GET without Origin, but not a foreign Origin or host', () => {
    production();
    expect(() =>
      checkOrigin(new Request('https://xolt.uz/api/equipment', { method: 'GET' })),
    ).not.toThrow();
    expect(() =>
      checkOrigin(
        new Request('https://www.xolt.uz/api/public/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {
          method: 'GET',
        }),
      ),
    ).not.toThrow();
    expect(() => checkOrigin(request('https://evil.example', 'GET'))).toThrow();
    expect(() =>
      checkOrigin(
        new Request('https://xolt.youtobe83a61a.workers.dev/api/equipment', { method: 'GET' }),
      ),
    ).toThrow();
  });
  it('rejects cross-site browser requests even when the host is allowed', () => {
    production();
    expect(() =>
      checkOrigin(
        new Request('https://xolt.uz/api/equipment', {
          method: 'GET',
          headers: { 'Sec-Fetch-Site': 'cross-site' },
        }),
      ),
    ).toThrow();
  });
  it('still allows the official origins when APP_ORIGIN is missing', () => {
    production();
    expect(() => checkOrigin(request('https://xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('https://www.xolt.uz'))).not.toThrow();
  });
  it('does not let a spoofed forwarded host reopen workers.dev', () => {
    production();
    const forged = new Request('https://xolt.youtobe83a61a.workers.dev/api/bootstrap', {
      method: 'GET',
      headers: { 'X-Forwarded-Host': 'xolt.uz' },
    });
    expect(gateApiRequest(forged).ok).toBe(false);
    expect(gateApiRequest(forged).code).toBe('FORBIDDEN_HOST');
  });
});
describe('development origin checks', () => {
  it('keeps localhost and the preview open, and rejects foreign mutations', () => {
    env.NODE_ENV = 'test';
    expect(() =>
      checkOrigin(request('http://localhost:3000', 'POST', 'http://localhost:3000/api/equipment')),
    ).not.toThrow();
    expect(() =>
      checkOrigin(
        new Request('http://localhost:3000/api/equipment', {
          method: 'POST',
          headers: { Origin: 'https://preview-1.e2b.app' },
        }),
      ),
    ).not.toThrow();
    expect(() => checkOrigin(request('https://evil.example'))).toThrow();
  });
});
describe('public API classification', () => {
  it('allows exactly the Telegram webhook POST without browser Origin, but keeps host/CSRF gates', () => {
    env.NODE_ENV = 'production';
    const hook = new Request('https://xolt.uz/api/telegram/forum', { method: 'POST' });
    expect(isPublicApi('/api/telegram/forum', 'POST')).toBe(true);
    expect(isPublicApi('/api/telegram/forum', 'GET')).toBe(false);
    expect(gateApiRequest(hook).ok).toBe(true);
    expect(
      gateApiRequest(new Request('https://evil.example/api/telegram/forum', { method: 'POST' })).ok,
    ).toBe(false);
    expect(
      gateApiRequest(
        new Request('https://xolt.uz/api/telegram/forum', {
          method: 'POST',
          headers: { 'Sec-Fetch-Site': 'cross-site' },
        }),
      ).ok,
    ).toBe(false);
    expect(
      gateApiRequest(new Request('https://xolt.uz/api/equipment', { method: 'POST' })).ok,
    ).toBe(false);
  });
  it('opens only the customer page plus login, logout and the guarded Telegram webhook', () => {
    const token = 'a'.repeat(32);
    expect(isPublicApi('/api/public/' + token, 'GET')).toBe(true);
    expect(isPublicApi('/api/public/' + token + '/photo', 'GET')).toBe(true);
    expect(isPublicApi('/api/public/' + token + '/avatar', 'GET')).toBe(true);
    expect(isPublicApi('/api/auth/login', 'POST')).toBe(true);
    expect(isPublicApi('/api/auth/logout', 'POST')).toBe(true);
    expect(isPublicApi('/api/bootstrap', 'GET')).toBe(false);
    expect(isPublicApi('/api/equipment', 'GET')).toBe(false);
    expect(isPublicApi('/api/images/11111111-1111-4111-8111-111111111111', 'GET')).toBe(false);
    expect(isPublicApi('/api/public/short', 'GET')).toBe(false);
    expect(isPublicApi('/api/auth/login', 'GET')).toBe(false);
  });
});
describe('image URL allowlist', () => {
  it('accepts only https imgbb image hosts', () => {
    expect(safeImgbbUrl('https://i.ibb.co/abc/photo.jpg')).toBe(true);
    expect(safeImgbbUrl('http://i.ibb.co/abc/photo.jpg')).toBe(false);
    expect(safeImgbbUrl('https://i.ibb.co.evil.example/x.jpg')).toBe(false);
    expect(safeImgbbUrl('https://evil.example/i.ibb.co/x.jpg')).toBe(false);
    expect(safeImgbbUrl('not a url')).toBe(false);
  });
});
