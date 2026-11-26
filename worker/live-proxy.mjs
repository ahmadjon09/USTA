const LIVE_PATH = '/api/ai/live';
const LIVE_DIAGNOSTICS_PATH = '/api/ai/live/diagnostics';
const MAX_CLIENT_FRAME_BYTES = 512 * 1024;
const MAX_PENDING_MESSAGES = 8;

function jsonError(status, message, code, details = {}) {
  return new Response(JSON.stringify({ error: message, code, ...details }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function decodeSocketMessage(data) {
  if (typeof data === 'string') return { text: data, payload: data };
  if (data instanceof ArrayBuffer) {
    return { text: new TextDecoder().decode(data), payload: data };
  }
  if (ArrayBuffer.isView(data)) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { text: new TextDecoder().decode(bytes), payload: bytes };
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    const payload = await data.arrayBuffer();
    return { text: new TextDecoder().decode(payload), payload };
  }
  return { text: null, payload: null };
}

function requestHasSameOrigin(request) {
  const origin = request.headers.get('origin');
  return !!origin && origin === new URL(request.url).origin;
}

// Qayta ulanishda brauzer faqat sessiya belgisini yuboradi. Setup baribir
// serverda yasaladi, shuning uchun belgi uzunligi va alifbosi tekshiriladi.
function resumptionHandle(request) {
  const handle = new URL(request.url).searchParams.get('resume');
  if (!handle || handle.length > 512 || !/^[A-Za-z0-9_\-+/=.]+$/.test(handle)) return '';
  return handle;
}

function safeProviderCode(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && /^[A-Z0-9_.-]{1,64}$/i.test(value)) return value;
  return '';
}

function safeProviderMessage(value, apiKey) {
  if (typeof value !== 'string') return '';
  let message = value.replaceAll(apiKey, '[maxfiy]').replace(/\s+/g, ' ').trim();
  message = message.replace(/([?&](?:key|access_token)=)[^&\s]+/gi, '$1[maxfiy]');
  return message.slice(0, 240);
}

function providerErrorInfo(error, apiKey) {
  if (!error || typeof error !== 'object') return { code: '', message: '' };
  return {
    code: safeProviderCode(error.status) || safeProviderCode(error.code),
    message: safeProviderMessage(error.message, apiKey),
  };
}

function upstreamRejected(response, apiKey, providerError) {
  const info = providerErrorInfo(providerError, apiKey);
  const upstreamStatus = Number.isInteger(response.status) ? response.status : undefined;
  const reason = info.code || (upstreamStatus ? `HTTP ${upstreamStatus}` : 'noma’lum javob');
  const message = info.message
    ? `Gemini Live ulanishni rad etdi (${reason}): ${info.message}`
    : `Gemini Live ulanishni rad etdi (${reason}). API kaliti ruxsati, loyiha va model nomini tekshiring.`;
  return jsonError(503, message, 'GEMINI_UPSTREAM_REJECTED', {
    ...(upstreamStatus ? { upstreamStatus } : {}),
    ...(info.code ? { upstreamCode: info.code } : {}),
  });
}

function setupRejected(error, apiKey) {
  const info = providerErrorInfo(error, apiKey);
  const reason = info.code ? ` (${info.code})` : '';
  const message = info.message
    ? `Gemini Live sessiya sozlamasini rad etdi${reason}: ${info.message}`
    : `Gemini Live sessiya sozlamasini rad etdi${reason}. Model va API ruxsatlarini tekshiring.`;
  return jsonError(503, message, 'GEMINI_SETUP_REJECTED', {
    ...(info.code ? { upstreamCode: info.code } : {}),
  });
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

export function createLiveProxy({
  appWorker,
  fetchImpl = (...args) => fetch(...args),
  setupTimeoutMs = 12_000,
} = {}) {
  if (!appWorker || typeof appWorker.fetch !== 'function')
    throw new TypeError('A same-origin application Worker is required');

  async function sessionConfiguration(request, env, ctx) {
    const publicUrl = new URL(request.url);
    const headers = new Headers({
      'content-type': 'application/json',
      // Preserve the public custom-domain host on this in-process subrequest;
      // the API host allowlist must not see an internal Worker/service host.
      host: publicUrl.host,
      origin: request.headers.get('origin') ?? '',
      'sec-fetch-site': 'same-origin',
    });
    const cookie = request.headers.get('cookie');
    if (cookie) headers.set('cookie', cookie);
    const userAgent = request.headers.get('user-agent');
    if (userAgent) headers.set('user-agent', userAgent);

    // Run through the same Next API authentication, origin checks, rate limit,
    // and workspace lookup as an ordinary signed-in request.
    return appWorker.fetch(
      new Request(new URL('/api/ai/live/session', request.url), {
        method: 'POST',
        headers,
        body: '{}',
      }),
      env,
      ctx,
    );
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
        error: jsonError(
          503,
          'Ovozli AI proksi sozlamasi noto‘g‘ri.',
          'GEMINI_PROXY_NOT_CONFIGURED',
        ),
      };
    return { session };
  }

  async function openUpstreamSocket(session, env) {
    const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
    if (apiKey.length < 10)
      return {
        error: jsonError(
          503,
          'Ovozli AI ulanmagan. Cloudflare Worker’da GEMINI_API_KEY secretini sozlang.',
          'GEMINI_NOT_CONFIGURED',
        ),
      };

    let upstreamUrl;
    try {
      upstreamUrl = new URL(session.endpoint);
    } catch {
      return {
        error: jsonError(
          503,
          'Gemini Live endpoint noto‘g‘ri sozlangan.',
          'GEMINI_ENDPOINT_INVALID',
        ),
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

    // This mirrors Google's official JS SDK URL: the persistent API key is
    // added only to this server-to-Google handshake, never to browser config.
    upstreamUrl.protocol = 'https:';
    upstreamUrl.searchParams.delete('key');
    upstreamUrl.searchParams.set('key', apiKey);

    let upstreamResponse;
    try {
      upstreamResponse = await fetchImpl(upstreamUrl, { headers: { Upgrade: 'websocket' } });
    } catch {
      return {
        error: jsonError(
          503,
          'Gemini Live serveriga ulanish amalga oshmadi. Cloudflare Worker tarmog‘ini tekshiring.',
          'GEMINI_UNAVAILABLE',
        ),
      };
    }
    const upstream = upstreamResponse.webSocket;
    if (upstreamResponse.status !== 101 || !upstream) {
      let payload = null;
      try {
        payload = await upstreamResponse.json();
      } catch {
        try {
          await upstreamResponse.body?.cancel();
        } catch {}
      }
      return {
        error: upstreamRejected(upstreamResponse, apiKey, payload?.error),
      };
    }
    return { upstream, apiKey };
  }

  function waitForSetupComplete(upstream, setup, apiKey) {
    return new Promise((resolve) => {
      let settled = false;
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        upstream.removeEventListener?.('message', onMessage);
        upstream.removeEventListener?.('close', onClose);
        upstream.removeEventListener?.('error', onError);
      };
      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };
      const onMessage = (event) => {
        void (async () => {
          const decoded = await decodeSocketMessage(event.data);
          if (decoded.text === null) return;
          let message;
          try {
            message = JSON.parse(decoded.text);
          } catch {
            finish({
              error: jsonError(
                503,
                'Gemini Live’dan sessiya sozlamasi uchun tushunarsiz javob keldi.',
                'GEMINI_SETUP_INVALID_RESPONSE',
              ),
            });
            return;
          }
          if (message && Object.hasOwn(message, 'setupComplete')) {
            finish({ ok: true });
            return;
          }
          if (message?.error) finish({ error: setupRejected(message.error, apiKey) });
        })().catch(() =>
          finish({
            error: jsonError(
              503,
              'Gemini Live javobini tekshirib bo‘lmadi.',
              'GEMINI_SETUP_INVALID_RESPONSE',
            ),
          }),
        );
      };
      const onClose = (event) => {
        const closeCode = Number.isInteger(event.code) ? event.code : 1006;
        const reason = safeProviderMessage(event.reason, apiKey);
        finish({
          error: jsonError(
            503,
            `Gemini Live sessiya sozlamasi tugamasdan ulanishni yopdi (${closeCode})${reason ? `: ${reason}` : '.'}`,
            'GEMINI_SETUP_CLOSED',
            { upstreamCloseCode: closeCode },
          ),
        });
      };
      const onError = () =>
        finish({
          error: jsonError(
            503,
            'Gemini Live sessiya sozlamasi paytida WebSocket xatosi yuz berdi.',
            'GEMINI_SETUP_FAILED',
          ),
        });

      upstream.addEventListener('message', onMessage);
      upstream.addEventListener('close', onClose);
      upstream.addEventListener('error', onError);
      timer = setTimeout(
        () =>
          finish({
            error: jsonError(
              504,
              `Gemini Live ${setupTimeoutMs / 1000} soniyada sessiya sozlamasiga javob bermadi.`,
              'GEMINI_SETUP_TIMEOUT',
            ),
          }),
        setupTimeoutMs,
      );
      try {
        upstream.send(JSON.stringify(setup));
      } catch {
        finish({
          error: jsonError(
            503,
            'Gemini Live sessiya sozlamasini yuborib bo‘lmadi.',
            'GEMINI_SETUP_FAILED',
          ),
        });
      }
    });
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
      const setup = await waitForSetupComplete(
        connected.upstream,
        configured.session.setup,
        connected.apiKey,
      );
      if (setup.error) return setup.error;
    } catch {
      return jsonError(
        503,
        'Gemini Live to‘liq sessiya tekshiruvini yakunlab bo‘lmadi.',
        'GEMINI_DIAGNOSTIC_FAILED',
      );
    } finally {
      try {
        connected.upstream.close(1000, 'Diagnostic complete');
      } catch {}
    }
    return new Response(JSON.stringify({ ok: true, phase: 'setup' }), {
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
    // Uzilgan sessiya qayta ulansa, Google'ga oldingi holat belgisi beriladi.
    const resume = resumptionHandle(request);
    if (resume) session.setup.setup.sessionResumption = { handle: resume };

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    upstream.accept();

    let setupReady = false;
    let closed = false;
    let setupTimer;
    let upstreamMessageChain = Promise.resolve();
    const pending = [];
    const closeBoth = (code = 1000, reason = 'Session closed') => {
      if (closed) return;
      closed = true;
      clearTimeout(setupTimer);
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
      upstreamMessageChain = upstreamMessageChain
        .then(async () => {
          if (closed) return;
          const decoded = await decodeSocketMessage(event.data);
          if (decoded.text !== null) {
            try {
              const message = JSON.parse(decoded.text);
              if (message && Object.hasOwn(message, 'setupComplete') && !setupReady) {
                setupReady = true;
                clearTimeout(setupTimer);
                for (const queued of pending.splice(0)) upstream.send(queued);
              }
            } catch {
              // Forward provider errors and other protocol messages unchanged.
            }
          }
          if (decoded.payload === null) {
            closeBoth(1003, 'Unsupported Gemini Live message');
            return;
          }
          try {
            server.send(decoded.payload);
          } catch {
            closeBoth(1011, 'Browser WebSocket send failed');
          }
        })
        .catch(() => closeBoth(1011, 'Gemini Live message processing failed'));
    });
    upstream.addEventListener('close', (event) =>
      closeBoth(event.code || 1000, 'Gemini Live closed'),
    );
    upstream.addEventListener('error', () => closeBoth(1011, 'Gemini Live WebSocket error'));

    setupTimer = setTimeout(() => {
      if (!setupReady) closeBoth(1013, 'Gemini Live setup timeout');
    }, setupTimeoutMs);

    try {
      upstream.send(JSON.stringify(session.setup));
    } catch {
      closeBoth(1011, 'Gemini Live setup failed');
      return jsonError(503, 'Gemini Live sessiyasini sozlab bo‘lmadi.', 'GEMINI_SETUP_FAILED');
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  return {
    fetch(request, env, ctx) {
      const pathname = new URL(request.url).pathname;
      if (pathname === LIVE_PATH) return proxyLiveSocket(request, env, ctx);
      if (pathname === LIVE_DIAGNOSTICS_PATH) return diagnoseLiveSocket(request, env, ctx);
      return null;
    },
  };
}
