import { withRepository } from '@/lib/server/repository';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '@/lib/server/password';
import { AppError } from '@/lib/server/errors';
import {
  createAuthorizationCode,
  getClient,
  isValidCodeChallenge,
  normalizeScope,
  requestOrigin,
} from '@/lib/server/oauth';
import { rateLimit } from '@/lib/server/security';
import { phoneSchema } from '@/lib/validation';

/**
 * Second half of the consent flow: verify the workshop account and either mint a
 * one-time authorization code or send the user back with an error.
 *
 * The account check happens here, in the Worker, and never through
 * `/api/auth/login`: a connector must not receive the browser session cookie, and
 * the app session must not be created by a third-party redirect. Every field is
 * re-validated against the stored client, so a tampered hidden input cannot turn
 * this into an open redirect.
 *
 * Two callers hit this route:
 * - the hydrated form in `app/authorize/authorize-form.tsx`, which posts with
 *   `accept: application/json` and gets `{ redirect }` back (it navigates with
 *   `location.assign`, so no form submission is involved at all);
 * - a browser without JavaScript, which posts the form natively and gets HTML.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The hydrated form asks for JSON; a plain browser post does not. */
const wantsJson = (request: Request) =>
  (request.headers.get('accept') ?? '').toLowerCase().includes('application/json');

type Outcome =
  /** A URL the browser must visit next (client redirect URI or `/authorize`). */
  | { kind: 'go'; url: string }
  /** Nothing safe to redirect to: render the reason. */
  | { kind: 'fail'; status: number; title: string; message: string };

const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

const noStoreHtml = (status: number, title: string, message: string) =>
  new Response(
    `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#ffffff;color:#0f172a;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="max-width:520px;margin:12vh auto;padding:28px;border:1px solid #e2e8f0;border-radius:16px">
<h1 style="margin:0 0 8px;font-size:17px">${escapeHtml(title)}</h1>
<p style="margin:0;color:#475569">${escapeHtml(message)}</p>
</main></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...securityHeaders } },
  );

/**
 * The final hop, for the no-JavaScript path.
 *
 * The CSP of this app is `form-action 'self'`, and Chrome applies that directive
 * to every redirect of a form submission - a server 303 straight to the connector
 * (`https://chatgpt.com/...`) is refused with “Sending form data to
 * 'https://xolt.uz/authorize/consent' violates … form-action 'self'”. A
 * same-origin target therefore stays a plain 303, while a cross-origin one is
 * handed to the browser as a white page that navigates itself (meta refresh plus
 * a real link). Navigation is not restricted by `form-action`, so the grant
 * completes exactly as before.
 */
const finishHtml = (url: string) => {
  const href = escapeHtml(url);
  return new Response(
    `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url=${href}"><meta name="referrer" content="no-referrer">
<title>Ulanish yakunlanmoqda</title></head>
<body style="margin:0;background:#ffffff;color:#0f172a;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="max-width:520px;margin:12vh auto;padding:28px;border:1px solid #e2e8f0;border-radius:16px">
<h1 style="margin:0 0 8px;font-size:17px">Ulanish yakunlanmoqda</h1>
<p style="margin:0 0 16px;color:#475569">Brauzer avtomatik davom etadi. Davom etmasa, quyidagi havolani bosing.</p>
<p style="margin:0"><a href="${href}" rel="noreferrer" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#0f172a;color:#ffffff;text-decoration:none;font-weight:600">Davom etish</a></p>
</main></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...securityHeaders } },
  );
};

function respond(request: Request, base: string, outcome: Outcome) {
  if (wantsJson(request)) {
    if (outcome.kind === 'go')
      return new Response(JSON.stringify({ ok: true, redirect: outcome.url }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...securityHeaders },
      });
    return new Response(
      JSON.stringify({
        ok: false,
        error: {
          code: outcome.status === 400 ? 'invalid_request' : 'server_error',
          message: `${outcome.title}: ${outcome.message}`,
        },
      }),
      {
        status: outcome.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...securityHeaders },
      },
    );
  }
  if (outcome.kind === 'fail') return noStoreHtml(outcome.status, outcome.title, outcome.message);
  const target = new URL(outcome.url, base);
  if (target.origin === base)
    return new Response(null, {
      status: 303,
      headers: { Location: target.toString(), ...securityHeaders },
    });
  return finishHtml(target.toString());
}

export async function POST(request: Request) {
  const base = requestOrigin(request);
  const origin = request.headers.get('origin');
  // A cross-site form post must never mint a code, even with a valid password.
  if (origin && origin !== base)
    return respond(request, base, {
      kind: 'fail',
      status: 403,
      title: 'So‘rov rad etildi',
      message: 'So‘rov boshqa saytdan yuborildi.',
    });

  const form = await request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : '';
  };

  const clientId = field('client_id'),
    redirectUri = field('redirect_uri'),
    state = field('state'),
    scope = field('scope'),
    resource = field('resource'),
    codeChallenge = field('code_challenge'),
    method = field('code_challenge_method') || 'S256',
    // `phone` is the normalised E.164 value the client component submits;
    // `phone_display` is what a no-JavaScript submit sends from the visible
    // input. Both are normalised below, exactly like the login API does it.
    rawPhone = field('phone').trim() || field('phone_display').trim(),
    password = field('password').slice(0, 128),
    decision = field('decision');

  const client = clientId ? await getClient(clientId) : null;
  if (!client || !client.redirectUris.includes(redirectUri))
    return respond(request, base, {
      kind: 'fail',
      status: 400,
      title: 'So‘rov yaroqsiz',
      message: 'Ilova yoki qaytish manzili tasdiqlanmadi.',
    });
  if (method !== 'S256' || !isValidCodeChallenge(codeChallenge))
    return respond(request, base, {
      kind: 'fail',
      status: 400,
      title: 'So‘rov yaroqsiz',
      message: 'PKCE code_challenge (S256) talab qilinadi.',
    });
  if (resource && resource !== `${base}/mcp`)
    return respond(request, base, {
      kind: 'fail',
      status: 400,
      title: 'So‘rov yaroqsiz',
      message: 'resource manzili bu serverga mos emas.',
    });

  const backToAuthorize = (error: string): Outcome => {
    const target = new URL('/authorize', base);
    const repeat: Record<string, string> = {
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: method,
      state,
      scope,
      resource,
    };
    for (const [key, value] of Object.entries(repeat))
      if (value) target.searchParams.set(key, value);
    target.searchParams.set('error', error);
    return { kind: 'go', url: target.toString() };
  };

  const backToClient = (params: Record<string, string>): Outcome => {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(params))
      if (value) target.searchParams.set(key, value);
    return { kind: 'go', url: target.toString() };
  };

  if (decision !== 'allow')
    return respond(request, base, backToClient({ error: 'access_denied', state }));

  // The account is stored with an E.164 phone (`+998901234567`). Without this
  // step `90 123 45 67` or `998 90 123 45 67` would not match any row and a
  // correct password would be reported as wrong.
  const parsedPhone = phoneSchema.safeParse(rawPhone);
  if (!parsedPhone.success) return respond(request, base, backToAuthorize('invalid_phone'));
  const phone = parsedPhone.data;

  try {
    await rateLimit(request, 'AUTH_LIMITER', 'account:' + phone);
    const account = await withRepository(async (repo) => {
      const found = await repo.userByPhone(phone);
      // Always verify against a hash, so an unknown phone costs the same time.
      const valid = await verifyPassword(password, found?.passwordHash ?? DUMMY_PASSWORD_HASH);
      return found && valid ? found : null;
    });
    if (!account) return respond(request, base, backToAuthorize('invalid_credentials'));
    if (!account.active) return respond(request, base, backToAuthorize('account_inactive'));
    // Administrators and workers may receive the requested write scope. The
    // scope permits real intake creation (create_device); the MCP tool still
    // keeps AI draft writes and review administrator-only. Unknown legacy
    // roles remain read-only.
    const grantedScope =
      account.role === 'admin' || account.role === 'worker' ? normalizeScope(scope) : 'mcp:read';

    const code = await createAuthorizationCode({
      clientId: client.clientId,
      redirectUri,
      codeChallenge,
      userId: account.id,
      workspaceId: account.workspaceId,
      scope: grantedScope,
      resource: `${base}/mcp`,
    });
    return respond(request, base, backToClient({ code, state }));
  } catch (error) {
    const message = String((error as Error)?.message ?? '');
    if (error instanceof AppError) {
      if (error.code === 'RATE_LIMITED')
        return respond(request, base, backToAuthorize('rate_limited'));
      // A deployment that skipped `wrangler d1 migrations apply` cannot look up
      // accounts; say so instead of a generic 500.
      if (error.code === 'DATABASE_NOT_CONFIGURED')
        return respond(request, base, {
          kind: 'fail',
          status: 503,
          title: 'Baza ulanmagan',
          message: 'D1 ma’lumotlar bazasi sozlanmagan.',
        });
      console.error('OAuth consent failed', message);
      return respond(request, base, backToAuthorize('server_error'));
    }
    console.error('OAuth consent failed', message);
    if (/no such table|D1_ERROR|SQLITE_ERROR/i.test(message))
      return respond(request, base, {
        kind: 'fail',
        status: 503,
        title: 'Baza tayyor emas',
        message: 'D1 migratsiyalari qo‘llanmagan. `npm run d1:migrate` buyrug‘ini ishlating.',
      });
    return respond(request, base, {
      kind: 'fail',
      status: 500,
      title: 'Ichki xatolik',
      message: 'Qayta urinib ko‘ring.',
    });
  }
}
