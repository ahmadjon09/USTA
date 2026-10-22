import { afterEach, describe, expect, it } from 'vitest';
import { checkOrigin, safeImgbbUrl } from '@/lib/server/security';

// `process.env.NODE_ENV` is typed read-only by @types/node; this test needs to
// flip it to exercise the production branch of the origin check.
const env = process.env as Record<string, string | undefined>;

// APP_ORIGIN used to be compared as a single string. It may legitimately list a
// custom domain plus the workers.dev hostname, so every entry has to be honoured
// and a scheme-less hostname has to keep working.
const previous = { nodeEnv: env.NODE_ENV, appOrigin: env.APP_ORIGIN };
function request(origin: string, method = 'POST') {
  return new Request('https://xolt.uz/api/equipment', { method, headers: { Origin: origin } });
}
afterEach(() => {
  if (previous.nodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = previous.nodeEnv;
  if (previous.appOrigin === undefined) delete env.APP_ORIGIN;
  else env.APP_ORIGIN = previous.appOrigin;
});
describe('origin checks in production', () => {
  const production = (appOrigin: string) => {
    env.NODE_ENV = 'production';
    env.APP_ORIGIN = appOrigin;
  };
  it('accepts every origin in a comma-separated APP_ORIGIN', () => {
    production('https://xolt.uz,https://xolt.youtobe83a61a.workers.dev');
    expect(() => checkOrigin(request('https://xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('https://xolt.youtobe83a61a.workers.dev'))).not.toThrow();
  });
  it('treats a bare hostname as HTTPS', () => {
    production('xolt.uz');
    expect(() => checkOrigin(request('https://xolt.uz'))).not.toThrow();
    expect(() => checkOrigin(request('http://xolt.uz'))).toThrow();
  });
  it('rejects other origins and missing origins', () => {
    production('https://xolt.uz,https://xolt.youtobe83a61a.workers.dev');
    expect(() => checkOrigin(request('https://evil.example'))).toThrow();
    expect(() =>
      checkOrigin(new Request('https://xolt.uz/api/equipment', { method: 'POST' })),
    ).toThrow();
  });
  it('skips the check for safe GET requests', () => {
    production('https://xolt.uz');
    expect(() =>
      checkOrigin(new Request('https://xolt.uz/api/equipment', { method: 'GET' })),
    ).not.toThrow();
  });
  it('fails closed when APP_ORIGIN is missing', () => {
    env.NODE_ENV = 'production';
    delete env.APP_ORIGIN;
    expect(() => checkOrigin(request('https://xolt.uz'))).toThrow();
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
