import { z } from 'zod';
import { clientRegistrationSchema, oauthHeaders, registerClient } from '@/lib/server/oauth';
import { AppError } from '@/lib/server/errors';
import { rateLimit } from '@/lib/server/security';

/**
 * Dynamic client registration (RFC 7591).
 *
 * ChatGPT connectors register themselves here on first use; `mcp-remote` does the
 * same. Registration is public by design (the spec requires it), so it is rate
 * limited per IP and refuses any redirect URI that is not https or loopback.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const error = (status: number, code: string, description: string) =>
  new Response(JSON.stringify({ error: code, error_description: description }), {
    status,
    headers: { ...oauthHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });

export async function POST(request: Request) {
  try {
    if (!request.headers.get('content-type')?.includes('application/json'))
      return error(415, 'invalid_request', 'application/json kerak');
    await rateLimit(request, 'AUTH_LIMITER', 'oauth-register');
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return error(400, 'invalid_request', 'JSON noto‘g‘ri');
    }
    const parsed = clientRegistrationSchema.safeParse(body);
    if (!parsed.success)
      return error(
        400,
        'invalid_client_metadata',
        parsed.error.issues.map((issue) => issue.message).join('; '),
      );
    const client = await registerClient(parsed.data);
    return new Response(JSON.stringify(client), {
      status: 201,
      headers: { ...oauthHeaders, 'Content-Type': 'application/json; charset=utf-8' },
    });
  } catch (issue) {
    if (issue instanceof AppError) return error(issue.status, issue.code, issue.message);
    if (issue instanceof z.ZodError) return error(400, 'invalid_client_metadata', 'Noto‘g‘ri');
    console.error('OAuth registration failed', (issue as Error)?.message);
    return error(500, 'server_error', 'Ichki xatolik');
  }
}
