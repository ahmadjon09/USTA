import openNextWorker from './.open-next/worker.js';

const LIVE_PATH = '/api/ai/live';
const LIVE_DIAGNOSTICS_PATH = '/api/ai/live/diagnostics';
const MAX_CLIENT_FRAME_BYTES = 512 * 1024;
const MAX_PENDING_MESSAGES = 8;

function jsonError(status, message, code) {
  return new Response(JSON.stringify({ error: message, code }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function requestHasSameOrigin(request) {
  const origin = request.headers.get('origin');
  return !!origin && origin === new URL(request.url).origin;
}

async function sessionConfiguration(request, env, ctx) {
  const publicUrl = new URL(request.url);
  const headers = new Headers({
    'content-type': 'application/json',
    // Keep the public custom-domain host on this in-process subrequest. An
    // implicit Worker/service host can otherwise trip the production API host
    // allowlist (FORBIDDEN_HOST) before the session route is reached.
    host: publicUrl.host,
    origin: request.headers.get('origin') ?? '',
    'sec-fetch-site': 'same-origin',
  });
  const cookie = request.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);
  const userAgent = request.headers.get('user-agent');
  if (userAgent) headers.set('user-agent', userAgent);

  // Run through the same Next API authentication, origin checks, rate limit,
  // and workspace directory lookup as an ordinary signed-in request.
  return openNextWorker.fetch(
    new Request(new URL('/api/ai/live/session', request.url), {
      method: 'POST',
      headers,
      body: '{}',
    }),
    env,
    ctx,
  );
}

function clientMessageAllowed(data) {
  if (
    typeof data !== 'string' ||
    new TextEncoder().encode(data).byteLength > MAX_CLIENT_FRAME_BYTES
  )
    return false;
  try {
    const message = JSON.parse(data);
    if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
    const keys = Object.keys(message);
    // The setup is server-controlled. Only microphone input and function
    // responses are accepted from the browser after it joins the proxy.
    return keys.length === 1 && (keys[0] === 'realtimeInput' || keys[0] === 'toolResponse');
  } catch {
    return false;
  }
}

async function resolveLiveSession(request, env, ctx) {
  const configured = await sessionConfiguration(request, env, ctx);
  if (!configured.ok) {
    const text = await configured.text();
    return {
      error: new Response(text, {
        status: configured.status,
        headers: {
          'content-type': configured.headers.get('content-type') ?? 'application/json',
          'cache-control': 'private, no-store',
          'x-content-type-options': 'nosniff',
        },
      }),
    };
  }

  const session = await configured.json().catch(() => null);
  if (
    !session ||
    session.transport !== 'proxy' ||
    typeof session.endpoint !== 'string' ||
    typeof session.model !== 'string' ||
    !session.setup?.setup
  )
    return {
      error: jsonError(503, 'Ovozli AI proksi sozlamasi noto‘g‘ri.', 'GEMINI_PROXY_NOT_CONFIGURED'),
    };
  return { session };
}

async function openUpstreamSocket(session, env) {
  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  if (apiKey.length < 10)
    return {
      error: jsonError(
        503,
        'Ovozli AI ulanmagan. Serverda GEMINI_API_KEY sozlang.',
        'GEMINI_NOT_CONFIGURED',
      ),
    };

  let upstreamUrl;
  try {
    upstreamUrl = new URL(session.endpoint);
  } catch {
    return {
      error: jsonError(503, 'Gemini Live endpoint noto‘g‘ri sozlangan.', 'GEMINI_ENDPOINT_INVALID'),
    };
  }
  if (
    upstreamUrl.protocol !== 'wss:' ||
    upstreamUrl.hostname !== 'generativelanguage.googleapis.com' ||
    upstreamUrl.username ||
    upstreamUrl.password ||
    upstreamUrl.hash
  )
    return {
      error: jsonError(503, 'Gemini Live endpoint xavfsiz emas.', 'GEMINI_ENDPOINT_INVALID'),
    };

  // Workers' outbound WebSocket handshake uses HTTPS + Upgrade. The API key
  // is added only to this server-to-Google request; it never reaches the page.
  upstreamUrl.protocol = 'https:';
  upstreamUrl.searchParams.delete('key');
  upstreamUrl.searchParams.set('key', apiKey);

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(upstreamUrl, { headers: { Upgrade: 'websocket' } });
  } catch {
    return {
      error: jsonError(503, 'Gemini Live xizmatiga ulanib bo‘lmadi.', 'GEMINI_UNAVAILABLE'),
    };
  }
  const upstream = upstreamResponse.webSocket;
  if (upstreamResponse.status !== 101 || !upstream) {
    await upstreamResponse.body?.cancel().catch(() => {});
    return {
      error: jsonError(
        503,
        'Gemini Live ulanishni qabul qilmadi. Model yoki API kalitini tekshiring.',
        'GEMINI_UPSTREAM_REJECTED',
      ),
    };
  }
  return { upstream };
}

async function diagnoseLiveSocket(request, env, ctx) {
  if (request.method !== 'POST')
    return jsonError(405, 'Ulanish tekshiruvi uchun POST so‘rovi kerak.', 'METHOD_NOT_ALLOWED');
  if (!requestHasSameOrigin(request))
    return jsonError(403, 'Ovozli AI faqat shu ilovadan ulanadi.', 'ORIGIN_DENIED');

  const configured = await resolveLiveSession(request, env, ctx);
  if (configured.error) return configured.error;
  const connected = await openUpstreamSocket(configured.session, env);
  if (connected.error) return connected.error;
  try {
    connected.upstream.accept();
    connected.upstream.close(1000, 'Diagnostic complete');
  } catch {
    return jsonError(
      503,
      'Gemini Live tekshiruvini yakunlab bo‘lmadi.',
      'GEMINI_DIAGNOSTIC_FAILED',
    );
  }
  return new Response(JSON.stringify({ ok: true }), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function proxyLiveSocket(request, env, ctx) {
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return jsonError(426, 'Gemini Live uchun WebSocket ulanishi kerak.', 'WEBSOCKET_REQUIRED');
  if (!requestHasSameOrigin(request))
    return jsonError(403, 'Ovozli AI faqat shu ilovadan ulanadi.', 'ORIGIN_DENIED');

  const configured = await resolveLiveSession(request, env, ctx);
  if (configured.error) return configured.error;
  const opened = await openUpstreamSocket(configured.session, env);
  if (opened.error) return opened.error;
  const session = configured.session;
  const upstream = opened.upstream;

  const pair = new WebSocketPair();
  const client = pair[0];
  const server = pair[1];
  server.accept();
  upstream.accept();

  let setupReady = false;
  let closed = false;
  const pending = [];
  const closeBoth = (code = 1000, reason = 'Session closed') => {
    if (closed) return;
    closed = true;
    try {
      server.close(code, reason);
    } catch {}
    try {
      upstream.close(code, reason);
    } catch {}
  };

  server.addEventListener('message', (event) => {
    if (!clientMessageAllowed(event.data)) {
      closeBoth(1008, 'Invalid Live API message');
      return;
    }
    if (setupReady) {
      try {
        upstream.send(event.data);
      } catch {
        closeBoth(1011, 'Gemini Live send failed');
      }
      return;
    }
    if (pending.length >= MAX_PENDING_MESSAGES) {
      closeBoth(1013, 'Gemini Live setup timeout');
      return;
    }
    pending.push(event.data);
  });
  server.addEventListener('close', (event) => closeBoth(event.code || 1000, 'Browser closed'));
  server.addEventListener('error', () => closeBoth(1011, 'Browser WebSocket error'));

  upstream.addEventListener('message', (event) => {
    if (typeof event.data === 'string') {
      try {
        const message = JSON.parse(event.data);
        if (message?.setupComplete) {
          setupReady = true;
          for (const queued of pending.splice(0)) upstream.send(queued);
        }
      } catch {
        // Forward API error frames unchanged; the browser displays a safe,
        // localized connection message rather than echoing provider details.
      }
    }
    try {
      server.send(event.data);
    } catch {
      closeBoth(1011, 'Browser WebSocket send failed');
    }
  });
  upstream.addEventListener('close', (event) =>
    closeBoth(event.code || 1000, 'Gemini Live closed'),
  );
  upstream.addEventListener('error', () => closeBoth(1011, 'Gemini Live WebSocket error'));

  try {
    upstream.send(JSON.stringify(session.setup));
  } catch {
    closeBoth(1011, 'Gemini Live setup failed');
    return jsonError(503, 'Gemini Live sessiyasini sozlab bo‘lmadi.', 'GEMINI_SETUP_FAILED');
  }

  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env, ctx) {
    const pathname = new URL(request.url).pathname;
    if (pathname === LIVE_PATH) return proxyLiveSocket(request, env, ctx);
    if (pathname === LIVE_DIAGNOSTICS_PATH) return diagnoseLiveSocket(request, env, ctx);
    return openNextWorker.fetch(request, env, ctx);
  },
};
