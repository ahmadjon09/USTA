import { describe, expect, it } from 'vitest';
import { withPagesIsolationHeaders } from '../scripts/pages-headers.mjs';
import pagesWorker from '../deploy/pages/_worker.js';

const source = '/voice/*\n  Cache-Control: no-cache, must-revalidate\n/icons/*\n  Cache-Control: public\n';

describe('Pages static asset isolation', () => {
  it('leaves the default artifact non-isolated', () => {
    expect(withPagesIsolationHeaders(source, false)).toBe(source);
  });

  it('adds the opt-in policy to every static rule and the root document', () => {
    const headers = withPagesIsolationHeaders(source, true);
    expect(headers.startsWith('/\n  Cross-Origin-Opener-Policy: same-origin\n')).toBe(true);
    expect(headers).toContain('/voice/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cache-Control: no-cache, must-revalidate');
    expect(headers).toContain('/icons/*\n  Cross-Origin-Opener-Policy: same-origin\n  Cross-Origin-Embedder-Policy: require-corp\n  Cache-Control: public');
    expect(headers.match(/Cross-Origin-Opener-Policy/g)).toHaveLength(3);
  });

  it('does not duplicate a policy when a global rule is already present', () => {
    const headers = withPagesIsolationHeaders('/*\n  Cache-Control: no-cache\n/voice/*\n  Cache-Control: no-cache\n', true);
    expect(headers.match(/Cross-Origin-Opener-Policy/g)).toHaveLength(1);
    expect(headers).toContain('/*\n  Cross-Origin-Opener-Policy: same-origin');
  });
});

describe('Pages voice proxy', () => {
  const request = () => new Request('https://xolt.uz/voice/asr-worker.js');
  const env = (isolate: boolean) => ({
    TINYASR_ENABLE_THREADS: isolate ? '1' : '0',
    ASSETS: {
      fetch: async () => new Response('worker', { headers: { 'content-type': 'text/plain' } }),
    },
    APP: { fetch: async () => new Response('dynamic') },
  });

  it('serves voice bytes from ASSETS without isolation by default', async () => {
    const response = await pagesWorker.fetch(request(), env(false));
    expect(await response.text()).toBe('worker');
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('cross-origin-opener-policy')).toBeNull();
    expect(response.headers.get('cross-origin-embedder-policy')).toBeNull();
  });

  it('adds isolation to voice assets only when explicitly enabled', async () => {
    const response = await pagesWorker.fetch(request(), env(true));
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(response.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  });

  it('adds isolation to dynamic responses only in opt-in mode', async () => {
    const dynamicRequest = () => new Request('https://xolt.uz/crm');
    const normal = await pagesWorker.fetch(dynamicRequest(), env(false));
    expect(normal.headers.get('cross-origin-opener-policy')).toBeNull();
    const isolated = await pagesWorker.fetch(dynamicRequest(), env(true));
    expect(isolated.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(isolated.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
  });
});
