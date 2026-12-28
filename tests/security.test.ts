import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { checkOrigin, safeImgbbUrl } from '@/lib/server/security';
import {
  buildContentSecurityPolicy,
  gateApiRequest,
  isPublicApi,
  VOICE_MODEL_ORIGIN,
} from '@/lib/security-policy';
import { TINYASR_MODEL_URL } from '@/lib/client/tinyasr-store';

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
    expect(() =>
      checkOrigin(fromApp({ 'x-usta-app': '1', Origin: 'https://evil.example' })),
    ).toThrow();
    expect(() =>
      checkOrigin(fromApp({ 'x-usta-app': '1', 'sec-fetch-site': 'cross-site' })),
    ).toThrow();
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
describe('content security policy', () => {
  const directive = (csp: string, name: string) =>
    csp
      .split('; ')
      .find((part) => part.startsWith(name + ' '))
      ?.slice(name.length + 1) ?? '';
  it('puts the per-request nonce on production scripts, with no unsafe-inline', () => {
    const csp = buildContentSecurityPolicy('testnonce123', false);
    expect(directive(csp, 'script-src')).toContain("'nonce-testnonce123'");
    expect(directive(csp, 'script-src')).toContain("'strict-dynamic'");
    expect(directive(csp, 'script-src')).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
  });
  it('lets TinyASR and the legacy ONNX runtime compile WASM without unsafe-eval', () => {
    // TinyASR compiles its pinned module; the legacy ONNX Runtime compiles
    // /asr/<version>/ort-wasm-*.wasm. Without 'wasm-unsafe-eval' the browser
    // refuses WebAssembly compilation, and the narrow form keeps string
    // evaluation blocked.
    const scriptSrc = directive(buildContentSecurityPolicy('testnonce123', false), 'script-src');
    expect(scriptSrc.split(' ')).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc.split(' ')).not.toContain("'unsafe-eval'");
  });
  it('allows only the pinned TinyASR asset origin, not a general GitHub proxy', () => {
    // The settings download fetches TINYASR_MODEL_URL; the CSP allowlist and
    // the model URL must name the same origin or the download is blocked.
    expect(new URL(TINYASR_MODEL_URL).origin).toBe(VOICE_MODEL_ORIGIN);
    for (const dev of [false, true]) {
      const csp = buildContentSecurityPolicy('testnonce123', dev);
      expect(directive(csp, 'connect-src')).toContain(VOICE_MODEL_ORIGIN);
      expect(directive(csp, 'connect-src')).not.toContain('github.com');
      expect(directive(csp, 'connect-src')).not.toContain('*');
    }
    expect(directive(buildContentSecurityPolicy('n', false), 'connect-src')).toContain(
      'wss://xolt.uz',
    );
  });
  it('gives the inline theme bootstrap in the root layout the middleware nonce', () => {
    // Regression: the layout script had no nonce, so production CSP blocked
    // it ("Executing inline script violates ... script-src"). The middleware
    // already forwards its nonce as the `x-nonce` request header.
    const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8');
    expect(layout).toContain("headers()).get('x-nonce')");
    expect(layout).toMatch(/<script[^>]*nonce=\{nonce\}/);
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
