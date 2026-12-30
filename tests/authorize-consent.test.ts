import { beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The consent route is the security gate of the connector flow, so it is tested
 * through its real `POST` handler: real OAuth store, real password hash, real
 * phone normalisation. Only the repository is replaced, because these cases are
 * about the HTTP contract, not about D1 (which `tests/mcp.test.ts` covers).
 */
const state = vi.hoisted(() => ({
  user: null as null | {
    id: string;
    workspaceId: string;
    phone: string;
    role: string;
    active: boolean;
    passwordHash: string;
  },
}));

vi.mock('@/lib/server/repository', () => ({
  withRepository: async (fn: (repo: unknown) => Promise<unknown>) =>
    fn({
      userByPhone: async (phone: string) => (state.user?.phone === phone ? state.user : null),
    }),
}));

import { POST } from '@/app/authorize/consent/route';
import { hashPassword } from '@/lib/server/password';
import {
  createAuthorizationCode,
  getClient,
  redeemAuthorizationCode,
  redeemRefreshToken,
  registerClient,
  verifyAccessToken,
} from '@/lib/server/oauth';

const BASE = 'https://xolt.uz';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const ADMIN_PHONE = '+998901234567';
const PASSWORD = 'TestParol123';

let clientId = '';
let codeChallenge = '';
let verifier = '';

async function currentChallenge() {
  verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  );
  codeChallenge = Buffer.from(digest).toString('base64url');
}

function consentRequest(
  fields: Record<string, string>,
  options: { accept?: string; origin?: string | null } = {},
) {
  const body = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state: 'state-1',
    scope: 'mcp:read mcp:write',
    decision: 'allow',
    ...fields,
  });
  const headers: Record<string, string> = {
    'content-type': 'application/x-www-form-urlencoded',
    accept: options.accept ?? 'text/html,application/xhtml+xml',
    host: 'xolt.uz',
  };
  const origin = options.origin === undefined ? BASE : options.origin;
  if (origin) headers.origin = origin;
  return new Request(`${BASE}/authorize/consent`, { method: 'POST', headers, body });
}

beforeAll(async () => {
  state.user = {
    id: '11111111-1111-4111-8111-111111111111',
    workspaceId: '22222222-2222-4222-8222-222222222222',
    phone: ADMIN_PHONE,
    role: 'admin',
    active: true,
    passwordHash: await hashPassword(PASSWORD),
  };
  const registered = await registerClient({
    client_name: 'ChatGPT',
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
  });
  clientId = registered.client_id;
  await currentChallenge();
});

describe('MCP consent: JSON caller (the hydrated form)', () => {
  it('accepts a formatted phone, because the server normalises it', async () => {
    await currentChallenge();
    const response = await POST(
      consentRequest(
        // Exactly what a person types on a phone keyboard.
        { phone: '90 123 45 67', password: PASSWORD },
        { accept: 'application/json' },
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    const payload = (await response.json()) as { ok: boolean; redirect: string };
    expect(payload.ok).toBe(true);
    const target = new URL(payload.redirect);
    expect(target.origin + target.pathname).toBe(REDIRECT);
    expect(target.searchParams.get('state')).toBe('state-1');
    // The minted code is real: it redeems with the PKCE verifier.
    const client = await getClient(clientId);
    expect(client).not.toBeNull();
    const redeemed = await redeemAuthorizationCode({
      code: target.searchParams.get('code')!,
      client: client!,
      redirectUri: REDIRECT,
      codeVerifier: verifier,
    });
    expect(redeemed.access_token).toBeTruthy();
    expect(redeemed.scope).toContain('mcp:read');
    // The grant belongs to the account that signed in, nothing else.
    const owner = await verifyAccessToken(redeemed.access_token);
    expect(owner?.userId).toBe(state.user!.id);
    expect(owner?.workspaceId).toBe(state.user!.workspaceId);
  });

  it('gives a worker the requested write scope for real device creation', async () => {
    const administrator = state.user!;
    state.user = { ...administrator, role: 'worker' };
    try {
      await currentChallenge();
      const response = await POST(
        consentRequest(
          { phone: '90 123 45 67', password: PASSWORD },
          { accept: 'application/json' },
        ),
      );
      const payload = (await response.json()) as { redirect: string };
      const target = new URL(payload.redirect);
      const client = await getClient(clientId);
      const redeemed = await redeemAuthorizationCode({
        code: target.searchParams.get('code')!,
        client: client!,
        redirectUri: REDIRECT,
        codeVerifier: verifier,
      });
      expect(redeemed.scope).toBe('mcp:read mcp:write');
      const refreshed = await redeemRefreshToken({
        refreshToken: redeemed.refresh_token,
        client: client!,
        scope: 'mcp:read mcp:write',
      });
      expect(refreshed.scope).toBe('mcp:read mcp:write');
    } finally {
      state.user = administrator;
    }
  });

  it('keeps an unrecognised legacy role read-only', async () => {
    const administrator = state.user!;
    state.user = { ...administrator, role: 'legacy' };
    try {
      await currentChallenge();
      const response = await POST(
        consentRequest(
          { phone: '90 123 45 67', password: PASSWORD },
          { accept: 'application/json' },
        ),
      );
      const payload = (await response.json()) as { redirect: string };
      const target = new URL(payload.redirect);
      const client = await getClient(clientId);
      const redeemed = await redeemAuthorizationCode({
        code: target.searchParams.get('code')!,
        client: client!,
        redirectUri: REDIRECT,
        codeVerifier: verifier,
      });
      expect(redeemed.scope).toBe('mcp:read');
      expect(redeemed.scope).not.toContain('mcp:write');
      await expect(
        redeemRefreshToken({
          refreshToken: redeemed.refresh_token,
          client: client!,
          scope: 'mcp:read mcp:write',
        }),
      ).rejects.toMatchObject({ code: 'invalid_scope' });
    } finally {
      state.user = administrator;
    }
  });

  it('falls back to the visible field when the hidden phone is empty', async () => {
    await currentChallenge();
    const response = await POST(
      consentRequest(
        { phone: '', phone_display: '998 90 123 45 67', password: PASSWORD },
        { accept: 'application/json' },
      ),
    );
    const payload = (await response.json()) as { ok: boolean; redirect: string };
    expect(payload.ok).toBe(true);
    expect(new URL(payload.redirect).searchParams.get('code')).toBeTruthy();
  });

  it('answers a wrong password with the same error the page knows', async () => {
    const response = await POST(
      consentRequest(
        { phone: '90 123 45 67', password: 'not-the-password' },
        { accept: 'application/json' },
      ),
    );
    const payload = (await response.json()) as { ok: boolean; redirect: string };
    const target = new URL(payload.redirect);
    expect(target.pathname).toBe('/authorize');
    expect(target.searchParams.get('error')).toBe('invalid_credentials');
    expect(target.searchParams.get('client_id')).toBe(clientId);
  });

  it('separates an unusable phone from a wrong password', async () => {
    const response = await POST(
      consentRequest({ phone: '12', password: PASSWORD }, { accept: 'application/json' }),
    );
    const payload = (await response.json()) as { redirect: string };
    expect(new URL(payload.redirect).searchParams.get('error')).toBe('invalid_phone');
  });
});

describe('MCP consent: no-JavaScript caller', () => {
  it('never answers with a cross-origin redirect (CSP form-action would block it)', async () => {
    await currentChallenge();
    const response = await POST(consentRequest({ phone: '90 123 45 67', password: PASSWORD }));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toContain('text/html');
    const html = await response.text();
    // The browser finishes the flow itself: a meta refresh plus a real link.
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain(REDIRECT);
    expect(html).toContain('code=');
  });

  it('keeps same-origin error redirects as plain 303s', async () => {
    const response = await POST(consentRequest({ phone: '90 123 45 67', password: 'wrong' }));
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get('location')!);
    expect(location.pathname).toBe('/authorize');
    expect(location.searchParams.get('error')).toBe('invalid_credentials');
  });

  it('refuses a cross-site form post before touching the account', async () => {
    const response = await POST(
      consentRequest(
        { phone: '90 123 45 67', password: PASSWORD },
        { origin: 'https://evil.example' },
      ),
    );
    expect(response.status).toBe(403);
  });

  it('refuses an unknown client or an unregistered redirect', async () => {
    const body = new URLSearchParams({
      client_id: 'mcp_unknownunknownunknown',
      redirect_uri: REDIRECT,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      decision: 'allow',
      phone: '90 123 45 67',
      password: PASSWORD,
    });
    const response = await POST(
      new Request(`${BASE}/authorize/consent`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          host: 'xolt.uz',
          origin: BASE,
        },
        body,
      }),
    );
    expect(response.status).toBe(400);
  });
});

describe('MCP consent: issued codes', () => {
  it('binds the code to the requesting client only', async () => {
    await currentChallenge();
    const code = await createAuthorizationCode({
      clientId,
      redirectUri: REDIRECT,
      codeChallenge,
      userId: state.user!.id,
      workspaceId: state.user!.workspaceId,
      scope: 'mcp:read',
      resource: `${BASE}/mcp`,
    });
    const other = await registerClient({
      client_name: 'Another app',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
    });
    const otherClient = await getClient(other.client_id);
    await expect(
      redeemAuthorizationCode({
        code,
        client: otherClient!,
        redirectUri: REDIRECT,
        codeVerifier: verifier,
      }),
    ).rejects.toBeTruthy();
  });
});
