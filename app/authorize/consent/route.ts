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
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHtml = (status: number, title: string, message: string) =>
  new Response(
    `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#ffffff;color:#0f172a;font:15px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="max-width:520px;margin:12vh auto;padding:28px;border:1px solid #e2e8f0;border-radius:16px">
<h1 style="margin:0 0 8px;font-size:17px">${title}</h1>
<p style="margin:0;color:#475569">${message}</p>
</main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    },
  );

export async function POST(request: Request) {
  const base = requestOrigin(request);
  const origin = request.headers.get('origin');
  // A cross-site form post must never mint a code, even with a valid password.
  if (origin && origin !== base)
    return noStoreHtml(403, 'So‘rov rad etildi', 'So‘rov boshqa saytdan yuborildi.');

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
    return noStoreHtml(400, 'So‘rov yaroqsiz', 'Ilova yoki qaytish manzili tasdiqlanmadi.');
  if (method !== 'S256' || !isValidCodeChallenge(codeChallenge))
    return noStoreHtml(400, 'So‘rov yaroqsiz', 'PKCE code_challenge (S256) talab qilinadi.');
  if (resource && resource !== `${base}/mcp`)
    return noStoreHtml(400, 'So‘rov yaroqsiz', 'resource manzili bu serverga mos emas.');

  const backToAuthorize = (error: string) => {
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
    return new Response(null, {
      status: 303,
      headers: {
        Location: target.toString(),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  };

  const backToClient = (params: Record<string, string>) => {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(params))
      if (value) target.searchParams.set(key, value);
    return new Response(null, {
      status: 303,
      headers: {
        Location: target.toString(),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  };

  if (decision !== 'allow') return backToClient({ error: 'access_denied', state });

  // The account is stored with an E.164 phone (`+998901234567`). Without this
  // step `90 123 45 67` or `998 90 123 45 67` would not match any row and a
  // correct password would be reported as wrong.
  const parsedPhone = phoneSchema.safeParse(rawPhone);
  if (!parsedPhone.success) return backToAuthorize('invalid_phone');
  const phone = parsedPhone.data;

  try {
    await rateLimit(request, 'AUTH_LIMITER', 'account:' + phone);
    const account = await withRepository(async (repo) => {
      const found = await repo.userByPhone(phone);
      // Always verify against a hash, so an unknown phone costs the same time.
      const valid = await verifyPassword(password, found?.passwordHash ?? DUMMY_PASSWORD_HASH);
      return found && valid ? found : null;
    });
    if (!account) return backToAuthorize('invalid_credentials');
    if (!account.active) return backToAuthorize('account_inactive');
    // AI drafts become customer-facing text after approval, so connectors are an
    // administrator capability, exactly like the review buttons in the app.
    if (account.role !== 'admin') return backToAuthorize('not_admin');

    const code = await createAuthorizationCode({
      clientId: client.clientId,
      redirectUri,
      codeChallenge,
      userId: account.id,
      workspaceId: account.workspaceId,
      scope: normalizeScope(scope),
      resource: `${base}/mcp`,
    });
    return backToClient({ code, state });
  } catch (error) {
    const message = String((error as Error)?.message ?? '');
    if (error instanceof AppError) {
      if (error.code === 'RATE_LIMITED') return backToAuthorize('rate_limited');
      if (error.code === 'DATABASE_NOT_CONFIGURED')
        return noStoreHtml(503, 'Baza ulanmagan', 'D1 ma’lumotlar bazasi sozlanmagan.');
      console.error('OAuth consent failed', message);
      return backToAuthorize('server_error');
    }
    console.error('OAuth consent failed', message);
    // A deployment that skipped `wrangler d1 migrations apply` cannot look up
    // accounts; say so instead of a generic 500.
    if (/no such table|D1_ERROR|SQLITE_ERROR/i.test(message))
      return noStoreHtml(
        503,
        'Baza tayyor emas',
        'D1 migratsiyalari qo‘llanmagan. `npm run d1:migrate` buyrug‘ini ishlating.',
      );
    return noStoreHtml(500, 'Ichki xatolik', 'Qayta urinib ko‘ring.');
  }
}
