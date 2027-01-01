import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { withRepository } from '@/lib/server/repository';
import { createMcpServer } from '@/lib/server/mcp/server';
import { authenticateMcpRequest, unauthorizedMcp } from '@/lib/server/mcp/auth';
import { AppError } from '@/lib/server/errors';
import { requestOrigin } from '@/lib/server/oauth';
import { rateLimit } from '@/lib/server/security';

/**
 * Remote MCP endpoint (Streamable HTTP, stateless).
 *
 * One `McpServer` + transport per request: Workers have no long-lived isolate, so
 * a session map would be wrong (see `sessionIdGenerator: undefined`). Every call
 * is authenticated with the OAuth bearer token issued by `/token`; without one
 * the response is the 401 that tells the connector where to authorize.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const json = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    },
  });

async function handle(request: Request): Promise<Response> {
  try {
    return await withRepository(async (repo) => {
      const session = await authenticateMcpRequest(request, repo);
      if (!session) return unauthorizedMcp(request);
      if (!session.scope.includes('mcp:read'))
        return unauthorizedMcp(request, 'The token has none of the accepted scopes');
      await rateLimit(request, 'PUBLIC_LIMITER', 'mcp:' + session.user.id);
      const transport = new WebStandardStreamableHTTPServerTransport({
        // Stateless: no session id, no standalone SSE stream.
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const server = createMcpServer({
        repo,
        workspaceId: session.user.workspaceId,
        origin: requestOrigin(request),
        actor: session.user,
        scope: session.scope,
        clientId: session.clientId,
        clientName: session.clientName,
      });
      await server.connect(transport);
      return transport.handleRequest(request);
    });
  } catch (error) {
    if (error instanceof AppError)
      return json(
        { jsonrpc: '2.0', error: { code: -32000, message: error.message }, id: null },
        error.status,
      );
    // Never leak a stack trace to a connector; log the message server-side.
    console.error('MCP request failed', (error as Error)?.message);
    return json(
      { jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null },
      500,
    );
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;

/** The endpoint is server-to-server; no browser preflight is needed or offered. */
export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, GET, DELETE', 'Cache-Control': 'no-store' },
  });
}
