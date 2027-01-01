import {
  OAuthError,
  authenticateClient,
  clientIdFromAssertion,
  oauthHeaders,
  redeemAuthorizationCode,
  redeemRefreshToken,
} from '@/lib/server/oauth';
import { AppError } from '@/lib/server/errors';
import { rateLimit } from '@/lib/server/security';

/**
 * OAuth 2.1 token endpoint: `authorization_code` (PKCE S256, mandatory) and
 * `refresh_token` (rotated on every use). Secrets are only ever returned in a
 * `no-store` response.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 16_384;

const error = (status: number, code: string, description: string) =>
  new Response(JSON.stringify({ error: code, error_description: description }), {
    status,
    headers: { ...oauthHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });

async function readParams(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await request.json()) as Record<string, unknown>;
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(body))
      if (typeof value === 'string') params[key] = value;
    return params;
  }
  const raw = (await request.text()).slice(0, MAX_BODY);
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(raw)) params[key] = value;
  return params;
}

/** `client_secret_basic` is accepted too; the spec permits either for confidential clients. */
function basicCredentials(header: string | null) {
  if (!header?.startsWith('Basic ')) return null;
  try {
    const decoded = atob(header.slice(6).trim());
    const index = decoded.indexOf(':');
    if (index < 0) return null;
    return {
      clientId: decodeURIComponent(decoded.slice(0, index)),
      clientSecret: decodeURIComponent(decoded.slice(index + 1)),
    };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const params = await readParams(request);
    await rateLimit(request, 'AUTH_LIMITER', 'oauth-token');
    const basic = basicCredentials(request.headers.get('authorization'));
    // ChatGPT ba'zan client_id o'rniga faqat client_assertion (sub) yuboradi.
    const clientId =
      basic?.clientId ??
      params.client_id ??
      clientIdFromAssertion(params.client_assertion ?? '') ??
      '';
    const clientSecret = basic?.clientSecret ?? params.client_secret ?? null;
    if (!clientId) return error(400, 'invalid_request', 'client_id kerak');
    const client = await authenticateClient(clientId, clientSecret || null);

    const grantType = params.grant_type;
    if (grantType === 'authorization_code') {
      const { code, redirect_uri: redirectUri, code_verifier: codeVerifier } = params;
      if (!code) return error(400, 'invalid_request', 'code kerak');
      if (!redirectUri) return error(400, 'invalid_request', 'redirect_uri kerak');
      if (!codeVerifier) return error(400, 'invalid_request', 'code_verifier kerak (PKCE)');
      const tokens = await redeemAuthorizationCode({
        code,
        client,
        redirectUri,
        codeVerifier,
        resource: params.resource ?? null,
      });
      return new Response(JSON.stringify(tokens), {
        headers: { ...oauthHeaders, 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    if (grantType === 'refresh_token') {
      if (!params.refresh_token) return error(400, 'invalid_request', 'refresh_token kerak');
      const tokens = await redeemRefreshToken({
        refreshToken: params.refresh_token,
        client,
        scope: params.scope ?? null,
        resource: params.resource ?? null,
      });
      return new Response(JSON.stringify(tokens), {
        headers: { ...oauthHeaders, 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    return error(
      400,
      'unsupported_grant_type',
      'Faqat authorization_code va refresh_token qo‘llanadi',
    );
  } catch (issue) {
    if (issue instanceof OAuthError) return error(issue.status, issue.code, issue.message);
    if (issue instanceof AppError)
      return error(
        issue.status,
        issue.code === 'RATE_LIMITED' ? 'temporarily_unavailable' : 'invalid_client',
        issue.message,
      );
    console.error('OAuth token request failed', (issue as Error)?.message);
    return error(500, 'server_error', 'Ichki xatolik');
  }
}

/** Advertise the supported methods for tooling that inspects the endpoint. */
export function GET() {
  return new Response(
    JSON.stringify({
      error: 'invalid_request',
      error_description: 'POST bilan murojaat qiling',
      issuer: 'ustaxona',
      token_endpoint: '/token',
    }),
    {
      status: 405,
      headers: {
        ...oauthHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'POST',
      },
    },
  );
}
