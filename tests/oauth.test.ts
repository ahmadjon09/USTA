import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OAuthError,
  clientIdFromAssertion,
  fetchCimdClient,
  authenticateClient,
  createAuthorizationCode,
  getClient,
  isAcceptableRedirectUri,
  normalizeScope,
  redeemAuthorizationCode,
  redeemRefreshToken,
  registerClient,
  requestOrigin,
  verifyAccessToken,
  verifyPkce,
} from '@/lib/server/oauth';
import { AppError } from '@/lib/server/errors';

// The KV namespace is absent under vitest, so `lib/server/oauth.ts` uses its
// per-process store. That is the same code path the endpoints use; only the
// backing map differs.

const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';

const randomVerifier = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');

async function challengeFor(verifier: string) {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  return Buffer.from(digest).toString('base64url');
}

async function publicClient() {
  const registered = await registerClient({
    client_name: 'ChatGPT',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
  });
  const client = await getClient(registered.client_id);
  expect(client).not.toBeNull();
  return { registered, client: client! };
}

async function authorizationCode(clientId: string) {
  const verifier = randomVerifier();
  const code = await createAuthorizationCode({
    clientId,
    redirectUri: REDIRECT,
    codeChallenge: await challengeFor(verifier),
    userId: '11111111-1111-4111-8111-111111111111',
    workspaceId: '22222222-2222-4222-8222-222222222222',
    scope: normalizeScope(null),
    resource: 'https://xolt.uz/mcp',
  });
  return { code, verifier };
}

describe('OAuth redirect validation', () => {
  it('accepts https and loopback only', () => {
    expect(isAcceptableRedirectUri(REDIRECT)).toBe(true);
    expect(isAcceptableRedirectUri('http://localhost:8787/callback')).toBe(true);
    expect(isAcceptableRedirectUri('http://127.0.0.1:3000/cb')).toBe(true);
    expect(isAcceptableRedirectUri('http://chatgpt.com/cb')).toBe(false);
    expect(isAcceptableRedirectUri('https://evil.example/cb#frag')).toBe(false);
    expect(isAcceptableRedirectUri('https://user:pass@evil.example/cb')).toBe(false);
    expect(isAcceptableRedirectUri('javascript:alert(1)')).toBe(false);
  });

  it('refuses to register an insecure redirect URI', async () => {
    await expect(
      registerClient({ redirect_uris: ['http://evil.example/callback'] } as never),
    ).rejects.toBeTruthy();
  });
});

describe('OAuth client registration', () => {
  it('issues a public client without a secret', async () => {
    const { registered, client } = await publicClient();
    expect(registered.client_id).toMatch(/^mcp_/);
    expect(registered.client_secret).toBeUndefined();
    expect(client.tokenEndpointAuthMethod).toBe('none');
    expect(client.redirectUris).toEqual([REDIRECT]);
  });

  it('ignores unknown client ids instead of throwing', async () => {
    expect(await getClient('mcp_doesnotexist')).toBeNull();
    expect(await getClient('not-a-client')).toBeNull();
  });

  it('requires the secret of a confidential client', async () => {
    const registered = await registerClient({
      client_name: 'mcp-remote',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(registered.client_secret).toBeTruthy();
    await expect(authenticateClient(registered.client_id, null)).rejects.toBeInstanceOf(AppError);
    await expect(authenticateClient(registered.client_id, 'wrong-secret')).rejects.toBeInstanceOf(
      AppError,
    );
    const client = await authenticateClient(registered.client_id, registered.client_secret!);
    expect(client.clientId).toBe(registered.client_id);
  });
});

describe('PKCE authorization code flow', () => {
  it('verifies S256 challenges', async () => {
    const verifier = randomVerifier();
    expect(await verifyPkce(verifier, await challengeFor(verifier))).toBe(true);
    expect(await verifyPkce(randomVerifier(), await challengeFor(verifier))).toBe(false);
    expect(await verifyPkce('short', await challengeFor(verifier))).toBe(false);
  });

  it('exchanges a code once and returns a verifiable access token', async () => {
    const { client } = await publicClient();
    const { code, verifier } = await authorizationCode(client.clientId);
    const tokens = await redeemAuthorizationCode({
      code,
      client,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    expect(tokens.token_type).toBe('Bearer');
    expect(tokens.refresh_token).toBeTruthy();
    const grant = await verifyAccessToken(tokens.access_token);
    expect(grant?.workspaceId).toBe('22222222-2222-4222-8222-222222222222');
    expect(grant?.clientId).toBe(client.clientId);
    expect(grant?.resource).toBe('https://xolt.uz/mcp');

    await expect(
      redeemAuthorizationCode({ code, client, redirectUri: REDIRECT, codeVerifier: verifier }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('consumes the code even when the verifier is wrong', async () => {
    const { client } = await publicClient();
    const { code, verifier } = await authorizationCode(client.clientId);
    const attempt = redeemAuthorizationCode({
      code,
      client,
      redirectUri: REDIRECT,
      codeVerifier: randomVerifier(),
    });
    await expect(attempt).rejects.toBeInstanceOf(OAuthError);
    await expect(
      redeemAuthorizationCode({ code, client, redirectUri: REDIRECT, codeVerifier: verifier }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('binds the code to the exact redirect URI and client', async () => {
    const { client } = await publicClient();
    const { code, verifier } = await authorizationCode(client.clientId);
    await expect(
      redeemAuthorizationCode({
        code,
        client,
        redirectUri: 'https://chatgpt.com/other',
        codeVerifier: verifier,
      }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
  });

  it('rotates refresh tokens', async () => {
    const { client } = await publicClient();
    const { code, verifier } = await authorizationCode(client.clientId);
    const tokens = await redeemAuthorizationCode({
      code,
      client,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    const refreshed = await redeemRefreshToken({ refreshToken: tokens.refresh_token, client });
    expect(refreshed.access_token).not.toBe(tokens.access_token);
    await expect(
      redeemRefreshToken({ refreshToken: tokens.refresh_token, client }),
    ).rejects.toMatchObject({ code: 'invalid_grant' });
    expect(await verifyAccessToken(refreshed.access_token)).not.toBeNull();
  });

  it('does not verify an unknown or truncated token', async () => {
    expect(await verifyAccessToken('')).toBeNull();
    expect(await verifyAccessToken('x'.repeat(64))).toBeNull();
  });
});

describe('Public origin', () => {
  const origin = (url: string, headers: Record<string, string> = {}) =>
    requestOrigin({ url, headers: { get: (key: string) => headers[key] ?? null } } as never);

  it('uses the address the client called, not the internal bind address', () => {
    expect(origin('http://0.0.0.0:3000/mcp', { host: 'localhost:3000' })).toBe(
      'http://localhost:3000',
    );
    expect(origin('https://xolt.uz/mcp', { host: 'xolt.uz' })).toBe('https://xolt.uz');
  });

  it('keeps the scheme a proxy reports', () => {
    expect(origin('http://internal/mcp', { host: 'xolt.uz', 'x-forwarded-proto': 'https' })).toBe(
      'https://xolt.uz',
    );
    // A value that is not a scheme is ignored instead of being pasted into a URL.
    expect(origin('http://internal/mcp', { host: 'xolt.uz', 'x-forwarded-proto': 'gopher' })).toBe(
      'http://xolt.uz',
    );
  });
});

describe('OAuth scopes', () => {
  it('grants only the scopes this server implements', () => {
    expect(normalizeScope('mcp:read')).toBe('mcp:read');
    expect(normalizeScope('mcp:read mcp:write')).toBe('mcp:read mcp:write');
    expect(normalizeScope('admin everything')).toBe('mcp:read mcp:write');
    expect(normalizeScope(null)).toBe('mcp:read mcp:write');
  });
});

describe('CIMD client metadata documents', () => {
  afterEach(() => vi.unstubAllGlobals());

  const chatGptDoc = (clientId: string) => ({
    client_id: clientId,
    client_name: 'ChatGPT',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
  });
  const jsonResponse = (doc: unknown) =>
    new Response(JSON.stringify(doc), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  it('accepts the ChatGPT-shaped document and treats it as a public client', async () => {
    const clientId = 'https://chatgpt.com/oauth/client.json';
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(chatGptDoc(clientId))));
    const client = await fetchCimdClient(clientId);
    expect(client?.clientId).toBe(clientId);
    expect(client?.clientName).toBe('ChatGPT');
    expect(client?.tokenEndpointAuthMethod).toBe('none');
    expect(client?.redirectUris).toEqual([REDIRECT]);
    expect(client?.source).toBe('cimd');
  });

  it('follows redirects, validating every hop', async () => {
    const clientId = 'https://redir-test.example/oauth/client.json';
    const doc = { ...chatGptDoc(clientId), client_name: 'Redirected' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === clientId)
          return new Response(null, {
            status: 302,
            headers: { location: 'https://cdn.example/meta/client.json' },
          });
        return jsonResponse(doc);
      }),
    );
    const client = await fetchCimdClient(clientId);
    expect(client?.clientId).toBe(clientId);
    expect(client?.clientName).toBe('Redirected');
  });

  it('refuses a redirect to a private host (SSRF)', async () => {
    const clientId = 'https://evil-redir.example/oauth/client.json';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://127.0.0.1/internal.json' },
          }),
      ),
    );
    expect(await fetchCimdClient(clientId)).toBeNull();
  });

  it('refuses a document that offers no "none" auth method', async () => {
    const clientId = 'https://jwt-only.example/oauth/client.json';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          ...chatGptDoc(clientId),
          token_endpoint_auth_methods_supported: ['private_key_jwt'],
        }),
      ),
    );
    expect(await fetchCimdClient(clientId)).toBeNull();
  });

  it('refuses a document whose client_id does not echo the URL', async () => {
    const clientId = 'https://mismatch.example/oauth/client.json';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(chatGptDoc('https://other.example/oauth/client.json'))),
    );
    expect(await fetchCimdClient(clientId)).toBeNull();
  });

  it('reads client_id from a client_assertion sub (lookup only)', () => {
    const b64 = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const assertion = `${b64({ alg: 'RS256' })}.${b64({
      sub: 'https://chatgpt.com/oauth/client.json',
      iss: 'https://chatgpt.com/oauth/client.json',
      aud: 'https://xolt.uz/token',
    })}.sig`;
    expect(clientIdFromAssertion(assertion)).toBe('https://chatgpt.com/oauth/client.json');
    expect(clientIdFromAssertion('not-a-jwt')).toBeNull();
    expect(clientIdFromAssertion(`${b64({})}.${b64({ sub: 'http://insecure.example/c' })}.s`)).toBeNull();
    expect(clientIdFromAssertion(`${b64({})}.${b64({ sub: 'mcp_abc123' })}.s`)).toBe('mcp_abc123');
  });
});
