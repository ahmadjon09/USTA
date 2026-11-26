import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveProxy } from '../worker/live-proxy.mjs';

const apiKey = 'server-only-gemini-key';
const session = {
  transport: 'proxy',
  model: 'gemini-3.8-live',
  endpoint:
    'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
  setup: {
    setup: { model: 'models/gemini-3.8-live', generationConfig: { responseModalities: ['TEXT'] } },
  },
};

function request(path = '/api/ai/live/diagnostics') {
  return new Request(`https://xolt.uz${path}`, {
    method: 'POST',
    headers: {
      Origin: 'https://xolt.uz',
      Cookie: 'session=authenticated-session-value',
      'User-Agent': 'live-proxy-test',
    },
    body: '{}',
  });
}

function sessionResponse() {
  return new Response(JSON.stringify(session), {
    headers: { 'content-type': 'application/json' },
  });
}

class FakeWebSocket {
  listeners = new Map<string, Set<(event: any) => void>>();
  sent: string[] = [];
  reply: unknown;

  constructor(reply?: unknown) {
    this.reply = reply;
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: any) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }

  accept() {}

  send(data: string) {
    this.sent.push(data);
    if (this.reply !== undefined) queueMicrotask(() => this.emit('message', { data: this.reply }));
  }

  close(code = 1000, reason = '') {
    this.emit('close', { code, reason });
  }
}

describe('Gemini Live Worker relay', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves the public host and authenticated browser headers on the session subrequest', async () => {
    const appFetch = vi.fn(
      async (_request: Request, _env: unknown, _ctx: unknown) =>
        new Response(
          JSON.stringify({ error: 'So‘rov manbasi ruxsat etilmagan', code: 'FORBIDDEN_HOST' }),
          {
            status: 403,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );
    const appWorker = { fetch: appFetch };
    const live = createLiveProxy({ appWorker });

    const response = await live.fetch(request(), {}, {});
    const internalRequest = appFetch.mock.calls[0]?.[0];
    const body = await response!.json();

    expect(internalRequest.url).toBe('https://xolt.uz/api/ai/live/session');
    expect(internalRequest.headers.get('host')).toBe('xolt.uz');
    expect(internalRequest.headers.get('origin')).toBe('https://xolt.uz');
    expect(internalRequest.headers.get('cookie')).toBe('session=authenticated-session-value');
    expect(internalRequest.headers.get('user-agent')).toBe('live-proxy-test');
    expect(body).toMatchObject({ code: 'FORBIDDEN_HOST' });
  });

  it('sends the full server-built setup and accepts a binary setupComplete frame', async () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ setupComplete: {} }));
    const upstream = new FakeWebSocket(bytes.buffer);
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      status: 101,
      webSocket: upstream,
    }));
    const live = createLiveProxy({ appWorker, fetchImpl });

    const response = await live.fetch(request(), { GEMINI_API_KEY: apiKey }, {});
    const body = await response!.json();
    const sentSetup = JSON.parse(upstream.sent[0] ?? '{}');
    const googleRequestUrl = new URL(String(fetchImpl.mock.calls[0]?.[0]));

    expect(body).toEqual({ ok: true, phase: 'setup' });
    expect(sentSetup).toEqual(session.setup);
    expect(googleRequestUrl.searchParams.get('key')).toBe(apiKey);
    expect(JSON.stringify(body)).not.toContain(apiKey);
  });

  it('reports an upstream HTTP 403 and safe provider details without exposing the API key', async () => {
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 403,
              status: 'PERMISSION_DENIED',
              message: 'This API key is not allowed to use Gemini Live.',
            },
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        ),
    );
    const live = createLiveProxy({ appWorker, fetchImpl });

    const response = await live.fetch(request(), { GEMINI_API_KEY: apiKey }, {});
    const body = await response!.json();

    expect(response!.status).toBe(503);
    expect(body).toMatchObject({
      code: 'GEMINI_UPSTREAM_REJECTED',
      upstreamStatus: 403,
      upstreamCode: 'PERMISSION_DENIED',
    });
    expect(body.error).toContain('not allowed to use Gemini Live');
    expect(JSON.stringify(body)).not.toContain(apiKey);
  });

  it('reports a WebSocket setup rejection and redacts an echoed credential', async () => {
    const upstream = new FakeWebSocket(
      new Blob([
        JSON.stringify({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: `Request rejected for key=${apiKey}`,
          },
        }),
      ]),
    );
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(async () => ({ status: 101, webSocket: upstream }));
    const live = createLiveProxy({ appWorker, fetchImpl });

    const response = await live.fetch(request(), { GEMINI_API_KEY: apiKey }, {});
    const body = await response!.json();

    expect(response!.status).toBe(503);
    expect(body).toMatchObject({
      code: 'GEMINI_SETUP_REJECTED',
      upstreamCode: 'PERMISSION_DENIED',
    });
    expect(body.error).toContain('key=[maxfiy]');
    expect(JSON.stringify(body)).not.toContain(apiKey);
  });

  it('times out when Gemini opens a socket but never acknowledges the session setup', async () => {
    const upstream = new FakeWebSocket();
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(async () => ({ status: 101, webSocket: upstream }));
    const live = createLiveProxy({ appWorker, fetchImpl, setupTimeoutMs: 5 });

    const response = await live.fetch(request(), { GEMINI_API_KEY: apiKey }, {});
    const body = await response!.json();

    expect(response!.status).toBe(504);
    expect(body.code).toBe('GEMINI_SETUP_TIMEOUT');
    expect(upstream.sent).toHaveLength(1);
  });

  it('rejects diagnostics from another origin before making internal or upstream requests', async () => {
    const appWorker = { fetch: vi.fn() };
    const fetchImpl = vi.fn();
    const live = createLiveProxy({ appWorker, fetchImpl });
    const foreign = new Request('https://xolt.uz/api/ai/live/diagnostics', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: '{}',
    });

    const response = await live.fetch(foreign, { GEMINI_API_KEY: apiKey }, {});

    expect(response?.status).toBe(403);
    expect(appWorker.fetch).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // WebSocketPair — Cloudflare runtime globali; testda o'rnini bosamiz.
  function stubWebSocketPair() {
    const client = new FakeWebSocket();
    const server = new FakeWebSocket();
    vi.stubGlobal('WebSocketPair', function WebSocketPair(this: Record<number, unknown>) {
      this[0] = client;
      this[1] = server;
    });
    return { client, server };
  }

  // Node'dagi Response 101 holatini qabul qilmaydi (Cloudflare'da ruxsat).
  // Tekshiruv Google'ga yuborilgan setup ustida — u allaqachon jo'natilgan.
  async function openProxySocket(
    live: ReturnType<typeof createLiveProxy>,
    query: string,
  ): Promise<void> {
    try {
      await live.fetch(socketRequest(query), { GEMINI_API_KEY: apiKey }, {});
    } catch (caught) {
      if (!(caught instanceof RangeError)) throw caught;
    }
  }

  // Qayta ulanish: brauzer bergan sessiya belgisi Google'ga uzatiladi.
  function socketRequest(query = '') {
    return new Request(`https://xolt.uz/api/ai/live${query}`, {
      method: 'GET',
      headers: {
        Origin: 'https://xolt.uz',
        Upgrade: 'websocket',
        Cookie: 'session=authenticated-session-value',
      },
    });
  }

  it('forwards a resumption handle so a dropped session keeps its context', async () => {
    stubWebSocketPair();
    const upstream = new FakeWebSocket(JSON.stringify({ setupComplete: {} }));
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(async () => ({ status: 101, webSocket: upstream }));
    const live = createLiveProxy({ appWorker, fetchImpl });

    await openProxySocket(live, '?resume=handle-abc_123');
    const sentSetup = JSON.parse(upstream.sent[0] ?? '{}');

    expect(sentSetup.setup.sessionResumption).toEqual({ handle: 'handle-abc_123' });
    // Setup baribir serverda yasaladi — brauzer uni o'zgartira olmaydi.
    expect(sentSetup.setup.model).toBe('models/gemini-3.8-live');
    expect(sentSetup.setup.generationConfig.responseModalities).toEqual(['TEXT']);
  });

  it('ignores a malformed resumption handle instead of passing it upstream', async () => {
    stubWebSocketPair();
    const upstream = new FakeWebSocket(JSON.stringify({ setupComplete: {} }));
    const appWorker = { fetch: vi.fn(async () => sessionResponse()) };
    const fetchImpl = vi.fn(async () => ({ status: 101, webSocket: upstream }));
    const live = createLiveProxy({ appWorker, fetchImpl });

    await openProxySocket(live, `?resume=${encodeURIComponent('bad handle "<script>')}`);
    const sentSetup = JSON.parse(upstream.sent[0] ?? '{}');

    expect(sentSetup.setup).not.toHaveProperty('sessionResumption');
  });
});
