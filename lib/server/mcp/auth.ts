import 'server-only';
import type { Repository } from '../repository';
import type { User } from '@/lib/types';
import { requestOrigin, resolveClient, verifyAccessToken } from '../oauth';

/**
 * Bearer-token authentication for the `/mcp` endpoint.
 *
 * Tokens are opaque and stored hashed in KV (see `lib/server/oauth.ts`), so this
 * module never trusts a header it has not resolved. The user is re-read on every
 * request: deactivating an account, demoting it, or moving it to another
 * workspace invalidates an already issued token immediately. The audience
 * (RFC 8707) must name this MCP endpoint. Role-based limits are enforced in
 * the service layer from this freshly loaded account — never from arguments.
 */
export interface McpSession {
  user: User;
  clientId: string;
  clientName: string;
  scope: string;
}

export async function authenticateMcpRequest(
  request: Request,
  repo: Repository,
): Promise<McpSession | null> {
  const header = request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+([A-Za-z0-9._~+/-]+=*)\s*$/i);
  if (!match) return null;
  const grant = await verifyAccessToken(match[1]);
  if (!grant) return null;
  if (grant.resource && grant.resource !== `${requestOrigin(request)}/mcp`) return null;
  const user = await repo.getUser(grant.userId);
  if (!user || !user.active || user.workspaceId !== grant.workspaceId) return null;
  const client = await resolveClient(grant.clientId);
  if (!client) return null;
  return {
    user,
    clientId: grant.clientId,
    clientName: client.clientName,
    scope: grant.scope,
  };
}

/**
 * 401 that points an MCP client at the protected-resource metadata (RFC 9728 +
 * MCP authorization spec). Without `resource_metadata` a connector cannot
 * discover `/authorize` and reports a bare "unauthorized" to the user.
 */
export function unauthorizedMcp(request: Request, description = 'Avval tizimga kiring') {
  const origin = requestOrigin(request);
  return new Response(JSON.stringify({ error: 'unauthorized', error_description: description }), {
    status: 401,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'WWW-Authenticate': `Bearer realm="ustaxona", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="mcp:read mcp:write", error="invalid_token"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
