import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignJWT } from 'jose';
import { handleRequest } from '@/lib/server/router';
import { AppError } from '@/lib/server/errors';
import {
  DEVELOPMENT_SESSION_COOKIE,
  LEGACY_SESSION_COOKIES,
  PRODUCTION_SESSION_COOKIE,
} from '@/lib/security-policy';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  listEquipment: vi.fn(),
  createEquipment: vi.fn(),
  updateEquipment: vi.fn(),
  updateOrganization: vi.fn(),
  notifyTelegramOfIntake: vi.fn(),
  equipmentStatistics: vi.fn(),
  getEquipment: vi.fn(),
  findByCode: vi.fn(),
  getWorkspace: vi.fn(),
  topicDistricts: vi.fn(),
  topicOrganizations: vi.fn(),
  topicMessages: vi.fn(),
  getTopicContract: vi.fn(),
  saveTopicContract: vi.fn(),
  markTopicRead: vi.fn(),
  markTopicScopeRead: vi.fn(),
  resetWorkerPassword: vi.fn(),
  notifyTelegramOfTopicAction: vi.fn(),
  exportPage: vi.fn(),
  publicEquipment: vi.fn(),
  withRepository: vi.fn(),
}));
vi.mock('@/lib/server/repository', () => ({
  withRepository: mocks.withRepository,
}));

vi.mock('@/lib/server/telegram', () => ({
  notifyTelegramOfIntake: mocks.notifyTelegramOfIntake,
  notifyTelegramOfTopicAction: mocks.notifyTelegramOfTopicAction,
}));

const secret = 'test-only-secret-at-least-thirty-two-characters';
async function token(expires = '1h', key = secret) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setJti('test-session')
    .setIssuer('xolt')
    .setAudience('xolt-web')
    .setExpirationTime(expires)
    .sign(new TextEncoder().encode(key));
}
function request(path: string, cookie?: string, origin?: string, method = 'GET', body?: unknown) {
  return new Request('https://xolt.uz' + path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie
        ? {
            Cookie:
              PRODUCTION_SESSION_COOKIE +
              '=' +
              cookie +
              '; ' +
              DEVELOPMENT_SESSION_COOKIE +
              '=' +
              cookie,
          }
        : {}),
      ...(origin ? { Origin: origin } : {}),
    },
  });
}
beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('AUTH_SECRET', secret);
  mocks.withRepository.mockImplementation((fn) => fn(mocks));
  mocks.session.mockResolvedValue(null);
  mocks.listEquipment.mockResolvedValue({ items: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('API authentication independent of middleware', () => {
  it.each([
    '/api/equipment',
    '/api/equipment/',
    '/api/bootstrap',
    '/api/topics',
    '/api/topics/messages?district=chust-tumani&organization=_no_org',
    '/api/topics/organizations?district=_unassigned',
    '/api/topics/devices/57bd0e6a-5543-4f28-a89d-20833d50401d',
    '/api/admin/statistics',
    '/api/me',
    '/api/workers',
    '/api/export',
    '/api/organizations',
    '/api/spare-parts',
    '/api/settings',
    '/api/uploads',
    '/api/qr/resolve',
    '/api/suggestions/phones',
    '/api/ai/voice',
    '/api/images/11111111-1111-4111-8111-111111111111',
    '/api/unknown',
  ])('blocks anonymous access to %s before touching the database', async (path) => {
    const response = await handleRequest(request(path));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('UNAUTHENTICATED');
    expect(mocks.withRepository).not.toHaveBeenCalled();
    expect(response.headers.get('Cache-Control')).toContain('no-store');
  });
  it('rejects a long fake cookie, forged signature and expired JWT', async () => {
    for (const cookie of [
      'x'.repeat(100),
      await token('1h', secret + 'wrong'),
      await token('-1h'),
    ]) {
      expect((await handleRequest(request('/api/equipment/', cookie))).status).toBe(403);
    }
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it('ignores the retired v1 session cookie names, so everybody signs in again', async () => {
    const legacyToken = await token();
    const cookie = LEGACY_SESSION_COOKIES.map((name) => name + '=' + legacyToken).join('; ');
    const response = await handleRequest(
      new Request('https://xolt.uz/api/equipment', { headers: { Cookie: cookie } }),
    );
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('UNAUTHENTICATED');
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it('rejects a valid JWT whose database session was revoked', async () => {
    const response = await handleRequest(request('/api/equipment', await token()));
    expect(response.status).toBe(403);
    expect(mocks.session).toHaveBeenCalledWith('test-session');
    expect(mocks.listEquipment).not.toHaveBeenCalled();
  });
  it('allows equipment only with a valid JWT and live database session', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'staff', workspaceId: 'workspace' } });
    expect((await handleRequest(request('/api/equipment/', await token()))).status).toBe(200);
    expect(mocks.listEquipment).toHaveBeenCalledWith('workspace', expect.any(Object));
  });
  it('passes archive scopes and keeps current and archived QR responses compatible', async () => {
    const user = { id: 'staff', workspaceId: 'workspace', role: 'worker' };
    const id = '57bd0e6a-5543-4f28-a89d-20833d50401d';
    mocks.session.mockResolvedValue({ user });
    const cookie = await token();
    mocks.listEquipment.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 8 });
    expect((await handleRequest(request('/api/equipment?archived=true', cookie))).status).toBe(200);
    expect(mocks.listEquipment).toHaveBeenCalledWith(
      'workspace',
      expect.objectContaining({ archived: true }),
    );
    mocks.getEquipment.mockResolvedValue({ id, archivedAt: '2026-12-28T00:00:00.000Z' });
    expect(
      (await handleRequest(request('/api/equipment/' + id + '?archived=true', cookie))).status,
    ).toBe(200);
    expect(mocks.getEquipment).toHaveBeenCalledWith('workspace', id, {
      includeArchived: true,
    });
    mocks.findByCode.mockResolvedValue({ id, archivedAt: '2026-12-28T00:00:00.000Z' });
    const response = await handleRequest(request('/api/qr/resolve?code=old-code', cookie));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, archived: true });
    mocks.findByCode.mockResolvedValue({ id, archivedAt: null });
    const activeResponse = await handleRequest(request('/api/qr/resolve?code=active-code', cookie));
    expect(activeResponse.status).toBe(200);
    expect(await activeResponse.json()).toEqual({ id });
  });
  it('updates an organization only in the authenticated workspace and returns the saved choice', async () => {
    const id = '57bd0e6a-5543-4f28-a89d-20833d50401d';
    const path = '/api/organizations/' + id;
    const origin = 'https://xolt.uz';
    const organization = { id, name: 'Muassasa', districtId: 'norin-tumani' };
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'current', role: 'worker' },
    });
    mocks.updateOrganization.mockResolvedValue(organization);
    const body = { name: ' Muassasa ', districtId: 'norin-tumani' };
    expect((await handleRequest(request(path, undefined, origin, 'PATCH', body))).status).toBe(403);
    expect(mocks.updateOrganization).not.toHaveBeenCalled();
    const cookie = await token();
    const response = await handleRequest(
      request(path + '?workspaceId=unrelated', cookie, origin, 'PATCH', body),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, organization });
    expect(mocks.updateOrganization).toHaveBeenCalledExactlyOnceWith('current', id, {
      name: 'Muassasa',
      districtId: 'norin-tumani',
    });
    for (const districtId of ['Norin tumani', '_other', ''])
      expect(
        (await handleRequest(request(path, cookie, origin, 'PATCH', { ...body, districtId })))
          .status,
      ).toBe(400);
    expect(mocks.updateOrganization).toHaveBeenCalledTimes(1);
    await handleRequest(request(path, cookie, origin, 'PATCH', { name: 'Muassasa' }));
    expect(mocks.updateOrganization).toHaveBeenLastCalledWith('current', id, { name: 'Muassasa' });
    await handleRequest(
      request(path, cookie, origin, 'PATCH', { name: 'Muassasa', districtId: null }),
    );
    expect(mocks.updateOrganization).toHaveBeenLastCalledWith('current', id, {
      name: 'Muassasa',
      districtId: null,
    });
  });
  it('lets the intake form send the district hint that scopes a spoken institution', async () => {
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'current', role: 'worker' },
    });
    const preflight = new Request('https://api.xolt.uz/api/ai/voice', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://xolt.uz',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,x-ustaxona-district',
        'Sec-Fetch-Site': 'same-site',
      },
    });
    const response = await handleRequest(preflight);
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('x-ustaxona-district');
  });
  it('schedules Telegram only once after successful intake, not on edit or failed intake', async () => {
    const user = { id: 'staff', workspaceId: 'current', role: 'worker' };
    const item = {
      id: '57bd0e6a-5543-4f28-a89d-20833d50401d',
      name: 'EKG apparati',
      orderNumber: '000093',
      phone: '+998901234567',
      publicToken: 'synthetic-qr-not-for-telegram',
    };
    mocks.session.mockResolvedValue({ user });
    mocks.createEquipment.mockImplementationOnce(async () => {
      expect(mocks.notifyTelegramOfIntake).not.toHaveBeenCalled();
      return item;
    });
    const cookie = await token();
    const origin = 'https://xolt.uz';
    const body = { name: item.name, phone: item.phone };
    const created = await handleRequest(
      request('/api/equipment?workspaceId=wrong', cookie, origin, 'POST', body),
    );
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual(item);
    expect(mocks.createEquipment).toHaveBeenCalledExactlyOnceWith(
      user,
      expect.objectContaining(body),
      expect.objectContaining({ source: 'web' }),
    );
    expect(mocks.notifyTelegramOfIntake).toHaveBeenCalledExactlyOnceWith('current', {
      name: item.name,
      orderNumber: item.orderNumber,
    });

    mocks.updateEquipment.mockResolvedValue(item);
    const edited = await handleRequest(
      request('/api/equipment/' + item.id, cookie, origin, 'PATCH', {
        name: 'After edit',
        version: 1,
      }),
    );
    expect(edited.status).toBe(200);
    expect(
      (
        await handleRequest(
          request('/api/equipment', cookie, origin, 'POST', { ...body, phone: 'invalid' }),
        )
      ).status,
    ).toBe(400);
    mocks.createEquipment.mockRejectedValueOnce(new AppError(400, 'Rasm topilmadi'));
    expect(
      (await handleRequest(request('/api/equipment', cookie, origin, 'POST', body))).status,
    ).toBe(400);
    expect(mocks.notifyTelegramOfIntake).toHaveBeenCalledTimes(1);
  });
  it('denies workers access to administrator statistics and retires the old metrics route', async () => {
    const cookie = await token();
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'workspace', role: 'worker' },
    });
    const response = await handleRequest(request('/api/admin/statistics', cookie));
    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe('FORBIDDEN');
    expect(mocks.equipmentStatistics).not.toHaveBeenCalled();
    // Administrator-only team routes are checked below with the same cookie.
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'workspace', role: 'admin' },
    });
    expect((await handleRequest(request('/api/admin/health', cookie))).status).toBe(404);
    const id = '57bd0e6a-5543-4f28-a89d-20833d50401d';
    const endpoint = `/api/workers/${id}/password`;
    expect(
      (
        await handleRequest(
          request(endpoint, cookie, 'https://xolt.uz', 'PATCH', { password: '123' }),
        )
      ).status,
    ).toBe(400);
    expect(mocks.resetWorkerPassword).not.toHaveBeenCalled();
    expect(
      (
        await handleRequest(
          request(endpoint, cookie, 'https://xolt.uz', 'PATCH', {
            password: '123456',
            workspaceId: 'other',
          }),
        )
      ).status,
    ).toBe(400);
    const resetResponse = await handleRequest(
      request(endpoint, cookie, 'https://xolt.uz', 'PATCH', { password: '123456' }),
    );
    expect(resetResponse.status).toBe(200);
    expect(mocks.resetWorkerPassword).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ role: 'admin' }),
      id,
      expect.stringMatching(/^pbkdf2-sha256\$/),
    );
    const hash = mocks.resetWorkerPassword.mock.calls[0][2];
    expect(hash).not.toContain('123456');
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'workspace', role: 'worker' },
    });
    expect(
      (
        await handleRequest(
          request(endpoint, cookie, 'https://xolt.uz', 'PATCH', { password: 'new-password' }),
        )
      ).status,
    ).toBe(403);
    expect(mocks.resetWorkerPassword).toHaveBeenCalledTimes(1);
  });
  it('validates the statistics filter and passes session scope, not a caller-selected workspace', async () => {
    mocks.session.mockResolvedValue({
      user: { id: 'staff', workspaceId: 'current', role: 'admin' },
    });
    mocks.equipmentStatistics.mockResolvedValue({ groups: [], names: { items: [], total: 0 } });
    const cookie = await token();
    const ok = await handleRequest(
      request('/api/admin/statistics?district=_unassigned&page=2&workspaceId=unrelated', cookie),
    );
    expect(ok.status).toBe(200);
    expect(mocks.equipmentStatistics).toHaveBeenCalledExactlyOnceWith('current', {
      range: undefined,
      districtId: null,
      page: 2,
    });
    for (const search of ['?period=hour', '?page=0', '?page=Infinity', '?district=Norin+tumani'])
      expect((await handleRequest(request('/api/admin/statistics' + search, cookie))).status).toBe(
        400,
      );
    expect(mocks.equipmentStatistics).toHaveBeenCalledTimes(1);
  });
  it('interprets the statistics period in Tashkent even at UTC month/year boundaries', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-31T19:00:00.000Z'));
      mocks.session.mockResolvedValue({
        user: { id: 'staff', workspaceId: 'current', role: 'admin' },
      });
      const cookie = await token();
      for (const [period, to] of [
        ['month', '2027-01-31T19:00:00.000Z'],
        ['year', '2027-12-31T19:00:00.000Z'],
      ]) {
        const response = await handleRequest(
          request(`/api/admin/statistics?period=${period}`, cookie),
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ period, district: null });
        expect(mocks.equipmentStatistics).toHaveBeenLastCalledWith('current', {
          range: { from: '2026-12-31T19:00:00.000Z', to },
          districtId: undefined,
          page: 1,
        });
      }
    } finally {
      vi.useRealTimers();
    }
  });
  it('passes Excel status and Tashkent date filters to the repository', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'staff', workspaceId: 'workspace' } });
    mocks.exportPage.mockResolvedValue({ items: [], nextCursor: null, snapshot: 'now' });
    const response = await handleRequest(
      request('/api/export?status=ready&range=custom&from=2026-10-01&to=2026-10-02', await token()),
    );
    expect(response.status).toBe(200);
    const [workspaceId, cursor, snapshot, filter] = mocks.exportPage.mock.calls[0];
    expect(workspaceId).toBe('workspace');
    expect(cursor).toBeNull();
    expect(typeof snapshot).toBe('string');
    // Tashkent (UTC+5) days: from is inclusive, to becomes the next midnight.
    expect(filter).toEqual({
      status: 'ready',
      from: '2026-09-30T19:00:00.000Z',
      to: '2026-10-02T19:00:00.000Z',
    });
  });
  it('accepts from_date / to_date as aliases of the custom range', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'staff', workspaceId: 'workspace' } });
    mocks.exportPage.mockResolvedValue({ items: [], nextCursor: null, snapshot: 'now' });
    const response = await handleRequest(
      request('/api/export?range=custom&from_date=2026-10-01&to_date=2026-10-02', await token()),
    );
    expect(response.status).toBe(200);
    expect(mocks.exportPage.mock.calls[0][3]).toMatchObject({
      from: '2026-09-30T19:00:00.000Z',
      to: '2026-10-02T19:00:00.000Z',
    });
  });
  it('defaults the export to the whole history', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'staff', workspaceId: 'workspace' } });
    mocks.exportPage.mockResolvedValue({ items: [], nextCursor: null, snapshot: 'now' });
    expect((await handleRequest(request('/api/export', await token()))).status).toBe(200);
    expect(mocks.exportPage.mock.calls[0][3]).toEqual({});
  });
  it.each([
    '/api/export?range=custom',
    '/api/export?range=custom&from=2026-10-05&to=2026-10-01',
    '/api/export?range=custom&from=2026-02-31',
    '/api/export?range=quarter',
    '/api/export?status=lost',
  ])('rejects an invalid export filter: %s', async (path) => {
    mocks.session.mockResolvedValue({ user: { id: 'staff', workspaceId: 'workspace' } });
    const response = await handleRequest(request(path, await token()));
    expect(response.status).toBe(400);
    expect(mocks.exportPage).not.toHaveBeenCalled();
  });
  it('never auto-authenticates API callers in demo mode', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DEMO_MODE', 'true');
    const response = await handleRequest(request('/api/equipment'));
    expect(response.status).toBe(403);
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it('leaves the token-scoped client endpoint accessible without a session', async () => {
    vi.stubEnv('NODE_ENV', 'test'); // local rate limiter
    mocks.publicEquipment.mockResolvedValue({
      id: 'private',
      workspaceId: 'private',
      status: 'ready',
      archivedAt: '2026-12-28T00:00:00.000Z',
    });
    const response = await handleRequest(request('/api/public/' + 'a'.repeat(32)));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ready' });
    expect(mocks.session).not.toHaveBeenCalled();
  });
  it('rejects foreign CORS origins even with a valid session', async () => {
    const response = await handleRequest(
      request('/api/equipment', await token(), 'https://evil.example'),
    );
    expect(response.status).toBe(403);
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it('allows official preflight without exposing any data or requiring cookies', async () => {
    const response = await handleRequest(
      request('/api/equipment', undefined, 'https://xolt.uz', 'OPTIONS'),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://xolt.uz');
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
});

describe('dedicated staff feed CORS', () => {
  const origin = 'https://tel.xolt.uz';
  const device = '/api/topics/devices/57bd0e6a-5543-4f28-a89d-20833d50401d';
  const image = '/api/images/57bd0e6a-5543-4f28-a89d-20833d50401d';
  const preflight = (path: string, method: string) =>
    new Request('https://xolt.uz' + path, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Sec-Fetch-Site': 'same-site',
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type, x-topics-viewer',
      },
    });
  it.each([
    ['/api/topics', 'GET'],
    ['/api/topics/organizations', 'GET'],
    ['/api/topics/messages', 'GET'],
    ['/api/topics/read', 'POST'],
    [device, 'PATCH'],
    [device + '/contract', 'PATCH'],
    [device, 'POST'],
    ['/api/uploads', 'POST'],
    ['/api/auth/logout', 'POST'],
    [image, 'GET'],
  ])('permits credentialed preflight for %s %s only', async (path, method) => {
    const response = await handleRequest(preflight(path, method));
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBe('true');
    expect(response.headers.get('Access-Control-Allow-Headers')).toContain('x-topics-viewer');
    expect(response.headers.get('Access-Control-Allow-Methods')).toBe(method);
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it.each([
    ['/api/auth/login', 'POST'],
    ['/api/equipment', 'GET'],
    ['/api/settings', 'PATCH'],
    ['/api/topics', 'POST'],
    ['/api/topics/read', 'GET'],
    [device, 'GET'],
    [device, 'DELETE'],
    ['/api/topics/not-a-route', 'GET'],
  ])('does not allow %s %s from the feed', async (path, method) => {
    const response = await handleRequest(preflight(path, method));
    expect(response.status).toBe(403);
    expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
  it('does not treat the frontend as an API host, allow its lookalikes or bypass fetch-site checks', async () => {
    for (const req of [
      new Request(origin + '/api/topics', { headers: { Origin: origin } }),
      new Request('https://www.xolt.uz/api/topics', { headers: { Origin: origin } }),
      new Request('https://xolt.uz/api/topics', { headers: { Origin: 'http://tel.xolt.uz' } }),
      new Request('https://xolt.uz/api/topics', { headers: { Origin: origin + '.evil.example' } }),
      new Request('https://xolt.uz/api/topics', {
        headers: { Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
      }),
      new Request('https://xolt.uz/api/topics', { headers: { 'Sec-Fetch-Site': 'same-site' } }),
    ]) {
      const response = await handleRequest(req);
      expect(response.status).toBe(403);
      expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    }
    const req = preflight('/api/topics/read', 'POST');
    req.headers.set('Access-Control-Request-Headers', 'authorization');
    expect((await handleRequest(req)).status).toBe(403);
  });
  it('sends a readable unauthenticated response but never gives out feed data', async () => {
    for (const [path, method] of [
      ['/api/topics', 'GET'],
      [image, 'GET'],
      ['/api/topics/read', 'POST'],
    ]) {
      const response = await handleRequest(request(path, undefined, origin, method));
      expect(response.status).toBe(403);
      expect((await response.json()).code).toBe('UNAUTHENTICATED');
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(response.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    }
    expect(mocks.withRepository).not.toHaveBeenCalled();
  });
});

describe('admin topics REST API', () => {
  const id = '57bd0e6a-5543-4f28-a89d-20833d50401d';
  const path = '/api/topics/devices/' + id;
  const origin = 'https://xolt.uz';
  const user = { id: 'staff', workspaceId: 'current', role: 'admin', fullName: 'Administrator' };
  const record = {
    id,
    version: 4,
    status: 'ready',
    orderNumber: '000018',
    name: 'UTT',
    publicToken: 'secret',
    phone: '+998901234567',
    logs: [],
  };
  beforeEach(() => {
    mocks.session.mockResolvedValue({ user });
    mocks.getEquipment.mockResolvedValue(record);
    mocks.getTopicContract.mockResolvedValue(null);
    mocks.updateEquipment.mockResolvedValue({ ...record, version: 5 });
    mocks.markTopicRead.mockResolvedValue(undefined);
  });
  it('denies workers on every feed route, including direct reads and contract writes', async () => {
    const worker = { ...user, role: 'worker' };
    mocks.session.mockResolvedValue({ user: worker });
    const cookie = await token();
    for (const [endpoint, method] of [
      ['/api/topics', 'GET'],
      ['/api/topics/organizations', 'GET'],
      ['/api/topics/messages', 'GET'],
      ['/api/topics/read', 'POST'],
      [path, 'POST'],
      [path, 'PATCH'],
      [path + '/contract', 'PATCH'],
    ]) {
      const response = await handleRequest(request(endpoint, cookie, origin, method));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'TOPICS_ADMIN_ONLY' });
    }
    expect(mocks.getWorkspace).not.toHaveBeenCalled();
    expect(mocks.topicOrganizations).not.toHaveBeenCalled();
    expect(mocks.topicMessages).not.toHaveBeenCalled();
    expect(mocks.markTopicScopeRead).not.toHaveBeenCalled();
    expect(mocks.getEquipment).not.toHaveBeenCalled();
    expect(mocks.updateEquipment).not.toHaveBeenCalled();
    expect(mocks.saveTopicContract).not.toHaveBeenCalled();
  });
  it('saves validated admin-only contract metadata without updating equipment or trusting client timestamps', async () => {
    const cookie = await token();
    const endpoint = path + '/contract?workspaceId=other';
    const contract = { issuedAt: '2026-11-19T10:00:00.000Z', note: 'Imzolandi' };
    mocks.saveTopicContract.mockResolvedValue(contract);
    const invalid = await handleRequest(
      request(endpoint, cookie, origin, 'PATCH', {
        issued: true,
        note: 'Imzolandi',
        issuedAt: contract.issuedAt,
      }),
    );
    expect(invalid.status).toBe(400);
    const response = await handleRequest(
      request(endpoint, cookie, origin, 'PATCH', {
        issued: true,
        note: ' Imzolandi ',
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(await response.json()).toEqual({ contract });
    expect(mocks.saveTopicContract).toHaveBeenCalledExactlyOnceWith(
      'current',
      id,
      {
        issued: true,
        note: 'Imzolandi',
      },
      user,
      expect.objectContaining({ source: 'web' }),
    );
    expect(mocks.updateEquipment).not.toHaveBeenCalled();
    expect(mocks.notifyTelegramOfTopicAction).not.toHaveBeenCalled();
  });
  it('treats the viewer header as an anti-stale guard, not a credential', async () => {
    const authenticated = request('/api/topics/organizations?district=chust-tumani', await token());
    authenticated.headers.set('x-topics-viewer', 'old:viewer');
    const response = await handleRequest(authenticated);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'SESSION_CHANGED' });
    expect(mocks.topicOrganizations).not.toHaveBeenCalled();
  });
  it('scopes pages to the session and never logs a background list read', async () => {
    mocks.topicMessages.mockResolvedValue({ items: [], before: null });
    const response = await handleRequest(
      request(
        '/api/topics/messages?district=_unassigned&organization=_no_org&before=000005&workspaceId=other',
        await token(),
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(mocks.topicMessages).toHaveBeenCalledExactlyOnceWith(user, {
      scope: { districtId: null, organizationId: null },
      before: '000005',
      search: '',
      status: undefined,
      contract: undefined,
      limit: 16,
    });
    expect(mocks.notifyTelegramOfTopicAction).not.toHaveBeenCalled();
    expect(mocks.markTopicRead).not.toHaveBeenCalled();
    expect(
      (
        await handleRequest(
          request(
            '/api/topics/messages?district=invalid%20slug&organization=_no_org',
            await token(),
          ),
        )
      ).status,
    ).toBe(400);
  });
  it('marks all current versions only for the authenticated scope and sends no view audit', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    mocks.markTopicScopeRead.mockResolvedValue(37);
    const cookie = await token();
    const path = '/api/topics/read';
    const body = { district: '_unassigned', organization: '_no_org' };
    const response = await handleRequest(
      request(path, cookie, 'https://tel.xolt.uz', 'POST', body),
    );
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.marked).toBe(37);
    expect(result.through).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(mocks.markTopicScopeRead).toHaveBeenCalledExactlyOnceWith(
      user,
      {
        districtId: null,
        organizationId: null,
      },
      result.through,
    );
    expect(mocks.markTopicRead).not.toHaveBeenCalled();
    expect(mocks.notifyTelegramOfTopicAction).not.toHaveBeenCalled();
    const spoofed = await handleRequest(
      request(path, cookie, origin, 'POST', { ...body, workspaceId: id }),
    );
    expect(spoofed.status).toBe(400);
    expect(mocks.markTopicScopeRead).toHaveBeenCalledTimes(1);
  });
  it('audits and marks a real device open, omitting the public QR credential', async () => {
    vi.stubEnv('NODE_ENV', 'test'); // Use the local rate limit in the absence of a Worker binding.
    const cookie = await token();
    expect((await handleRequest(request(path, cookie))).status).toBe(404);
    expect(mocks.getEquipment).not.toHaveBeenCalled();
    const read = await handleRequest(request(path + '?workspaceId=other', cookie, origin, 'POST'));
    expect(read.status).toBe(200);
    expect(await read.json()).not.toHaveProperty('publicToken');
    expect(mocks.getEquipment).toHaveBeenCalledExactlyOnceWith('current', id);
    expect(mocks.markTopicRead).toHaveBeenCalledExactlyOnceWith(user, id, 4);
    expect(mocks.notifyTelegramOfTopicAction).toHaveBeenCalledExactlyOnceWith(user, {
      action: 'viewed',
      orderNumber: '000018',
    });
    mocks.getEquipment.mockResolvedValueOnce(null);
    expect((await handleRequest(request(path, cookie, origin, 'POST'))).status).toBe(404);
    expect(mocks.notifyTelegramOfTopicAction).toHaveBeenCalledTimes(1);
  });
  it('audits committed repairs only, without note text or spoofable author data', async () => {
    const cookie = await token();
    const update = { version: 4, status: 'ready', repairNote: 'Private repair text' };
    expect(
      (await handleRequest(request(path, cookie, origin, 'PATCH', { ...update, userId: 'bad' })))
        .status,
    ).toBe(400);
    expect(mocks.updateEquipment).not.toHaveBeenCalled();
    mocks.updateEquipment.mockRejectedValueOnce(new AppError(409, 'Conflict', 'VERSION_CONFLICT'));
    expect((await handleRequest(request(path, cookie, origin, 'PATCH', update))).status).toBe(409);
    expect(mocks.notifyTelegramOfTopicAction).not.toHaveBeenCalled();
    expect((await handleRequest(request(path, cookie, origin, 'PATCH', update))).status).toBe(200);
    expect(mocks.updateEquipment).toHaveBeenLastCalledWith(
      user,
      id,
      update,
      expect.objectContaining({ source: 'web' }),
    );
    expect(mocks.markTopicRead).toHaveBeenCalledExactlyOnceWith(user, id, 5);
    expect(mocks.notifyTelegramOfTopicAction).toHaveBeenCalledExactlyOnceWith(user, {
      action: 'updated',
      orderNumber: '000018',
      status: 'ready',
      hasRepairNote: true,
      hasReceipt: false,
    });
  });
});
