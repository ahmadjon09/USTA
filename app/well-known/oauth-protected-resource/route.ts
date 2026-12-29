import { oauthHeaders, protectedResourceMetadata, requestOrigin } from '@/lib/server/oauth';

/**
 * RFC 9728 protected-resource metadata (MCP 2025-06-18 authorization spec).
 *
 * A client that receives `401 WWW-Authenticate: ... resource_metadata="..."` from
 * `/mcp` fetches this document to learn which authorization server issues the
 * tokens for this resource. `resource` is pinned to `<origin>/mcp`, so a token
 * minted for another deployment is not accepted here.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return new Response(JSON.stringify(protectedResourceMetadata(requestOrigin(request)), null, 2), {
    headers: {
      ...oauthHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
