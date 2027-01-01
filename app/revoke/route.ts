import {
  authenticateClient,
  oauthHeaders,
  revokeToken,
} from '@/lib/server/oauth';
import { AppError } from '@/lib/server/errors';

/**
 * OAuth 2.0 Token Revocation (RFC 7009). A connector calls this to disconnect;
 * revoking an access token also revokes its refresh pair from the same family.
 * Unknown tokens are still answered 200, as the RFC requires.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 16_384;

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

export async function POST(request: Request) {
  try {
    const params = await readParams(request);
    const token = params.token ?? '';
    if (!token)
      return new Response(
        JSON.stringify({ error: 'invalid_request', error_description: 'token kerak' }),
        { status: 400, headers: { ...oauthHeaders, 'Content-Type': 'application/json' } },
      );
    // Confidential clients authenticate; public (PKCE-only) clients do not.
    if (params.client_id)
      await authenticateClient(params.client_id, params.client_secret ?? null);
    await revokeToken(token);
    return new Response(null, { status: 200, headers: { ...oauthHeaders } });
  } catch (error) {
    if (error instanceof AppError)
      return new Response(
        JSON.stringify({ error: error.code, error_description: error.message }),
        { status: error.status, headers: { ...oauthHeaders, 'Content-Type': 'application/json' } },
      );
    console.error('OAuth revoke request failed', (error as Error)?.message);
    return new Response(
      JSON.stringify({ error: 'server_error', error_description: 'Ichki xatolik' }),
      { status: 500, headers: { ...oauthHeaders, 'Content-Type': 'application/json' } },
    );
  }
}
