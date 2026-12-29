import { authorizationServerMetadata, oauthHeaders, requestOrigin } from '@/lib/server/oauth';

/**
 * RFC 8414 metadata for the authorization server. A connector reads this after
 * discovering us from `/mcp`'s `WWW-Authenticate` header, and finds the
 * authorization, token and dynamic-registration endpoints here.
 *
 * The literal `/.well-known/...` paths are rewritten to `/well-known/...` in
 * next.config.ts: Next.js does not route a directory whose name starts with a
 * dot, and the standard URL must stay exactly as the spec writes it.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return new Response(
    JSON.stringify(authorizationServerMetadata(requestOrigin(request)), null, 2),
    {
      headers: {
        ...oauthHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        // Public metadata by definition; no credentials, no cookies.
        'Access-Control-Allow-Origin': '*',
      },
    },
  );
}
