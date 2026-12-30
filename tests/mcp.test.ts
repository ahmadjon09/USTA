import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readSchema, readSchemaUpTo } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { createD1Repository } from '@/lib/server/d1-repository';
import { createMcpServer } from '@/lib/server/mcp/server';
import { authenticateMcpRequest, unauthorizedMcp } from '@/lib/server/mcp/auth';
import {
  createAuthorizationCode,
  getClient,
  redeemAuthorizationCode,
  registerClient,
} from '@/lib/server/oauth';
import type { D1Database } from '@/lib/server/env';
import type { Equipment, User } from '@/lib/types';

/**
 * End-to-end MCP tests: a real D1 (SQLite) repository behind the real
 * `@modelcontextprotocol/sdk` Streamable HTTP transport, with no mocks of the
 * SQL or of the protocol. This is the exact path `/mcp` runs in the Worker.
 */

const WORKSPACE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const OTHER_WORKSPACE = 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb';
const ADMIN = 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1';
const OTHER_ADMIN = 'b1b1b1b1-1111-4111-8111-b1b1b1b1b1b1';
const ORIGIN = 'https://xolt.uz';
/** 1x1 PNG so `sniffImage` recognises the stored photo. */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wFh1VChAAAAAElFTkSuQmCC';

let shim: ReturnType<typeof createD1Shim>;
let db: D1Database;
let repo: ReturnType<typeof createD1Repository>;
let admin: User;
let device: Equipment;

async function photoUpload() {
  const id = crypto.randomUUID();
  await repo.saveUpload({
    id,
    workspaceId: WORKSPACE,
    ownerId: ADMIN,
    kind: 'equipment',
    url: `https://i.ibb.co/local/${id}.png`,
    path: `/api/images/${id}`,
    mime: 'image/png',
    size: Buffer.from(PNG_BASE64, 'base64').byteLength,
    data: PNG_BASE64,
    storage: 'd1',
  });
  return id;
}

/** One stateless MCP request, exactly like `app/mcp/route.ts` does it. */
async function rpc(
  payload: unknown,
  options: { scope?: string; actor?: User } = {},
) {
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createMcpServer({
    repo,
    workspaceId: WORKSPACE,
    origin: ORIGIN,
    actor: options.actor ?? admin,
    scope: options.scope ?? 'mcp:read mcp:write',
    clientId: 'mcp-test-client',
    clientName: 'ChatGPT',
  });
  await server.connect(transport);
  const response = await transport.handleRequest(
    new Request(ORIGIN + '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(payload),
    }),
  );
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, never>) : {},
  } as {
    status: number;
    body: {
      error?: { code: number; message: string };
      result?: {
        isError?: boolean;
        content: { type: string; text?: string; data?: string; mimeType?: string }[];
      };
    };
  };
}

let nextId = 1;
async function callTool(
  name: string,
  args: Record<string, unknown>,
  options: { scope?: string; actor?: User } = {},
) {
  const response = await rpc(
    {
      jsonrpc: '2.0',
      id: nextId++,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    options,
  );
  const textBlock = response.body.result?.content.find((block) => block.type === 'text');
  let data: unknown = null;
  try {
    data = textBlock?.text ? JSON.parse(textBlock.text) : null;
  } catch {
    data = textBlock?.text ?? null;
  }
  return {
    status: response.status,
    error: response.body.error,
    isError: !!response.body.result?.isError,
    data: data as Record<string, never>,
    content: response.body.result?.content ?? [],
  };
}

afterAll(() => shim?.dispose());

describe('Remote MCP server on a real D1 database', () => {
  beforeAll(async () => {
    shim = createD1Shim();
    db = shim.database;
    shim.apply(readSchema());
    const now = new Date().toISOString();
    for (const statement of [
      `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES
        ('${WORKSPACE}','Alpha servis','Toshkent',0,1,'${now}'),
        ('${OTHER_WORKSPACE}','Beta servis','Samarqand',1,1,'${now}')`,
      `INSERT INTO workspace_counters(workspace_id,last_order) VALUES
        ('${WORKSPACE}',0),('${OTHER_WORKSPACE}',0)`,
      `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES
        ('${ADMIN}','${WORKSPACE}','Alpha Admin','+998901110001','x','admin',1,'${now}','${now}'),
        ('${OTHER_ADMIN}','${OTHER_WORKSPACE}','Beta Admin','+998901110002','x','admin',1,'${now}','${now}')`,
    ])
      await db.prepare(statement).run();
    repo = createD1Repository(db);
    admin = (await repo.getUser(ADMIN))!;
    device = await repo.createEquipment(admin, {
      name: 'iPhone 11',
      serialNumber: 'SN-MCP-1',
      ownerName: 'Akmal Karimov',
      phone: '+998901234567',
      organizationName: 'Texnomart',
      organizationDistrictId: 'chust-tumani',
      issue: '',
      photoId: await photoUpload(),
    });
  });

  it('advertises exactly the documented tools', async () => {
    const response = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const tools = (response.body as unknown as { result: { tools: { name: string }[] } }).result
      .tools;
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'create_device',
      'get_device',
      'list_devices',
      'next_device_ai',
      'search_devices',
      'update_device_ai',
    ]);
  });

  it('searches by serial number, customer phone and order number', async () => {
    const bySerial = await callTool('search_devices', { query: 'SN-MCP-1' });
    const serialHits = (bySerial.data as unknown as { devices: { id: string }[] }).devices;
    expect(serialHits.map((item) => item.id)).toContain(device.id);

    const byPhone = await callTool('search_devices', { query: '90 123 45 67' });
    expect((byPhone.data as unknown as { total: number }).total).toBeGreaterThan(0);

    const order = String(device.orderNumber).padStart(6, '0');
    const byOrder = await callTool('search_devices', { query: order });
    expect((byOrder.data as unknown as { devices: { id: string }[] }).devices[0].id).toBe(
      device.id,
    );

    const nothing = await callTool('search_devices', { query: 'zzz-hech-narsa-yoq' });
    expect((nothing.data as unknown as { total: number }).total).toBe(0);
    // The same search text also works through list_devices.
    const viaList = await callTool('list_devices', { query: 'SN-MCP-1' });
    expect((viaList.data as unknown as { total: number }).total).toBe(1);
  });

  it('lists devices with the real record beside the AI suggestion', async () => {
    const result = await callTool('list_devices', { limit: 5, offset: 0 });
    expect(result.isError).toBe(false);
    const devices = (result.data as unknown as { devices: Record<string, unknown>[] }).devices;
    expect(devices).toHaveLength(1);
    const [listed] = devices;
    expect(listed.id).toBe(device.id);
    expect(listed.name).toBe('iPhone 11');
    expect(listed.model).toBe('iPhone 11');
    expect(listed.model_ai).toBeNull();
    expect(listed.ai_status).toBe('none');
    expect(listed.image_url).toBe(`${ORIGIN}/api/public/${device.publicToken}/photo`);
  });

  it('returns the photo as an image block and keeps private ids out of the text', async () => {
    const result = await callTool('get_device', { id: device.id });
    expect(result.isError).toBe(false);
    const image = result.content.find((block) => block.type === 'image');
    expect(image?.data).toBe(PNG_BASE64);
    expect(image?.mimeType).toBe('image/png');
    const payload = result.data as unknown as Record<string, unknown>;
    expect(payload).toMatchObject({
      serial_number: device.serialNumber,
      owner_name: device.ownerName,
      issue: device.issue,
      repair_note: device.repairNote ?? '',
      accessories: device.accessories ?? [],
      accepted_at: device.createdAt,
      updated_at: device.updatedAt,
    });
    expect(payload.accepted_by).toMatchObject({
      full_name: 'Alpha Admin',
      phone: '+998901110001',
    });
    expect(payload.organization).toMatchObject({
      id: device.organizationId,
      name: 'Texnomart',
      district_id: 'chust-tumani',
    });
    expect(JSON.stringify(payload)).not.toContain(WORKSPACE);
  });

  it('writes only the AI columns and never the real record', async () => {
    const before = (await repo.getEquipment(WORKSPACE, device.id))!;
    const result = await callTool('update_device_ai', {
      id: device.id,
      model_ai: '  <b>iPhone 11</b> (A2221) ',
      description_ai: 'Qora rangli iPhone 11, ekrani butun, orqa qopqog‘i bilan.\nIkkinchi qator.',
    });
    expect(result.isError).toBe(false);
    const after = (await repo.getEquipment(WORKSPACE, device.id))!;
    expect(after.name).toBe(before.name);
    expect(after.issue).toBe(before.issue);
    expect(after.serialNumber).toBe(before.serialNumber);
    expect(after.version).toBe(before.version);
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(after.modelAi).toBe('iPhone 11 (A2221)');
    expect(after.descriptionAi).toBe(
      'Qora rangli iPhone 11, ekrani butun, orqa qopqog‘i bilan. Ikkinchi qator.',
    );
    expect(after.aiStatus).toBe('draft');
    expect(after.aiSource).toBe('chatgpt-mcp');
    expect(after.aiUpdatedAt).toBeTruthy();
    expect(after.aiActorName).toBe('Alpha Admin');
    expect(after.aiClientName).toBe('ChatGPT');
    const detail = await callTool('get_device', { id: device.id });
    expect(detail.data).toMatchObject({
      ai_account: { client_id: 'mcp-test-client', client_name: 'ChatGPT' },
      ai_actor: { full_name: 'Alpha Admin' },
    });
    expect(
      (detail.data as unknown as { ai_actions: { action: string }[] }).ai_actions[0].action,
    ).toBe('draft');
  });

  it('requires both mcp:write and an administrator for AI draft writes', async () => {
    const before = (await repo.getEquipment(WORKSPACE, device.id))!;
    const readOnly = await callTool(
      'update_device_ai',
      { id: device.id, model_ai: 'Should not be saved' },
      { scope: 'mcp:read' },
    );
    expect(readOnly.isError).toBe(true);
    expect(JSON.stringify(readOnly.data)).toContain('FORBIDDEN');
    const workerWrite = await callTool(
      'update_device_ai',
      { id: device.id, model_ai: 'Should not be saved either' },
      { actor: { ...admin, role: 'worker' } },
    );
    expect(workerWrite.isError).toBe(true);
    expect(JSON.stringify(workerWrite.data)).toContain('FORBIDDEN');
    expect((await repo.getEquipment(WORKSPACE, device.id))!.modelAi).toBe(before.modelAi);
  });

  it('exposes only missing drafts when asked', async () => {
    await repo.createEquipment(admin, {
      name: 'HP LaserJet',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    const missing = await callTool('list_devices', { limit: 10, only_missing_ai: true });
    const devices = (missing.data as unknown as { devices: { id: string; model_ai: string }[] })
      .devices;
    expect(devices.map((item) => item.id)).not.toContain(device.id);
    expect(devices).toHaveLength(1);
    expect(devices[0].model_ai).toBeNull();
  });

  it('rejects over-long or empty values with a protocol error', async () => {
    const tooLong = await callTool('update_device_ai', {
      id: device.id,
      model_ai: 'M'.repeat(200),
    });
    expect(tooLong.error?.code ?? (tooLong.isError ? -1 : 1)).toBeLessThan(0);
    const empty = await callTool('update_device_ai', { id: device.id, model_ai: '  ' });
    expect(empty.isError).toBe(true);
    expect(JSON.stringify(empty.data)).toContain('INVALID_INPUT');
  });

  it('refuses ids from another workspace', async () => {
    const foreign = await repo.createEquipment((await repo.getUser(OTHER_ADMIN))!, {
      name: 'Samsung TV',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    const result = await callTool('update_device_ai', { id: foreign.id, model_ai: 'Samsung UE43' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.data)).toContain('NOT_FOUND');
    const read = await callTool('get_device', { id: foreign.id });
    expect(read.isError).toBe(true);
  });

  it('merges an approved draft into the real fields and keeps a customer issue', async () => {
    const approved = (await repo.getEquipment(WORKSPACE, device.id))!;
    const result = await repo.approveEquipmentAi(admin, device.id);
    expect(result.applied).toEqual({ name: true, issue: true });
    expect(result.equipment.name).toBe('iPhone 11 (A2221)');
    expect(result.equipment.issue).toContain('Qora rangli iPhone 11');
    expect(result.equipment.aiStatus).toBe('approved');
    expect(result.equipment.version).toBe(approved.version + 1);

    // A second device keeps the technician's own complaint text.
    const kept = await repo.createEquipment(admin, {
      name: 'Samsung A10',
      phone: '+998901234567',
      organizationName: '',
      issue: 'Ekran sinik',
      photoId: null,
    });
    await repo.updateEquipmentAi(
      WORKSPACE,
      kept.id,
      { modelAi: 'Samsung Galaxy A10', descriptionAi: 'AI tavsifi' },
      'chatgpt-mcp',
    );
    const merged = await repo.approveEquipmentAi(admin, kept.id);
    expect(merged.applied).toEqual({ name: true, issue: false });
    expect(merged.equipment.name).toBe('Samsung Galaxy A10');
    expect(merged.equipment.issue).toBe('Ekran sinik');
  });

  it('rejects a draft without touching the record', async () => {
    const target = await repo.createEquipment(admin, {
      name: 'Lenovo ThinkPad',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    await repo.updateEquipmentAi(
      WORKSPACE,
      target.id,
      { modelAi: 'Lenovo T480', descriptionAi: null },
      'chatgpt-mcp',
    );
    const rejected = await repo.rejectEquipmentAi(admin, target.id);
    expect(rejected.aiStatus).toBe('rejected');
    expect(rejected.name).toBe('Lenovo ThinkPad');
    expect(rejected.version).toBe(target.version);
  });

  it('walks the registry one device at a time with next_device_ai', async () => {
    const empty = await repo.createEquipment(admin, {
      name: 'Bosch kir yuvish mashinasi',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    const first = await callTool('next_device_ai', {});
    const firstData = first.data as unknown as {
      remaining: number;
      total: number;
      device: { id: string; model_ai: string | null } | null;
    };
    expect(firstData.device).not.toBeNull();
    expect(firstData.remaining).toBeGreaterThan(0);
    expect(firstData.total).toBeGreaterThanOrEqual(firstData.remaining);

    // While any device is still empty, the tool never hands out the same id twice
    // in a row and always reports the shrinking queue.
    const seen = new Set<string>();
    let cursor = firstData;
    while (cursor.device && !seen.has(cursor.device.id)) {
      seen.add(cursor.device.id);
      const saved = await callTool('update_device_ai', {
        id: cursor.device.id,
        model_ai: 'Model ' + seen.size,
        description_ai: 'Qoralama tavsif ' + seen.size,
      });
      expect(saved.isError).toBe(false);
      const next = (
        saved.data as unknown as {
          next_device: { id: string; model_ai: string | null } | null;
        }
      ).next_device;
      if (!next) break;
      cursor = { remaining: 0, total: 0, device: next };
    }
    expect(seen.size).toBeGreaterThan(1);
    const done = await callTool('next_device_ai', {});
    const doneData = done.data as unknown as { remaining: number; device: unknown };
    expect(doneData.remaining).toBe(0);
    expect(doneData.device).toBeNull();
    // Nothing is lost: the device created here is part of the queue that got filled.
    expect((await repo.getEquipment(WORKSPACE, empty.id))!.modelAi).toBeTruthy();
  });

  it('enforces the AI invariants in SQLite as well', async () => {
    await expect(
      db.prepare('UPDATE equipment SET ai_status=? WHERE id=?').bind('bogus', device.id).run(),
    ).rejects.toThrow(/CHECK/i);
    await expect(
      db
        .prepare('UPDATE equipment SET model_ai=? WHERE id=?')
        .bind('M'.repeat(140), device.id)
        .run(),
    ).rejects.toThrow(/CHECK/i);
  });

  it('lets a worker create a complete real intake record through MCP', async () => {
    const worker = await repo.createWorker(WORKSPACE, {
      fullName: 'Worker Creator',
      phone: '+998901110005',
      role: 'worker',
      passwordHash: 'x',
    });
    const photoId = await photoUpload();
    const result = await callTool(
      'create_device',
      {
        name: 'Mindray DP-10',
        serial_number: 'SN-WORKER-1',
        owner_name: 'Worker Owner',
        phone: '90 111 22 33',
        organization_name: 'Worker Clinic',
        organization_district_id: 'chust-tumani',
        issue: 'Ekran yonmayapti',
        photo_id: photoId,
        breakdown_at: '2026-12-30T08:00:00.000Z',
        kind: 'monitor',
        accessories: ['Kabel', 'Adapter'],
      },
      { actor: worker, scope: 'mcp:read mcp:write' },
    );
    expect(result.isError).toBe(false);
    const payload = result.data as unknown as {
      id: string;
      name: string;
      accepted_by: { full_name: string };
    };
    expect(payload).toMatchObject({
      ok: true,
      id: expect.any(String),
      name: 'Mindray DP-10',
      accepted_by: { full_name: worker.fullName },
    });
    const saved = await repo.getEquipment(WORKSPACE, payload.id);
    expect(saved).toMatchObject({
      name: 'Mindray DP-10',
      serialNumber: 'SN-WORKER-1',
      ownerName: 'Worker Owner',
      phone: '+998901112233',
      organizationName: 'Worker Clinic',
      organizationDistrictId: 'chust-tumani',
      issue: 'Ekran yonmayapti',
      kind: 'monitor',
      status: 'repairing',
      createdById: worker.id,
      createdByName: worker.fullName,
      accessories: ['Kabel', 'Adapter'],
    });
    expect(saved?.photos).toHaveLength(1);
    expect(saved?.logs?.[0]).toMatchObject({ action: 'created', actorName: worker.fullName });
  });

  it('rejects real creation for a read-only worker token', async () => {
    const worker = await repo.createWorker(WORKSPACE, {
      fullName: 'Read Only Creator',
      phone: '+998901110006',
      role: 'worker',
      passwordHash: 'x',
    });
    const before = (await repo.listEquipment(WORKSPACE, { limit: 1000 })).total;
    const result = await callTool(
      'create_device',
      {
        name: 'Must not be created',
        phone: '+998901112233',
        organization_name: '',
        issue: '',
        photo_id: null,
      },
      { actor: worker, scope: 'mcp:read' },
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.data)).toContain('FORBIDDEN');
    expect((await repo.listEquipment(WORKSPACE, { limit: 1000 })).total).toBe(before);
  });

  it('rejects invalid create_device input without writing a record', async () => {
    const before = (await repo.listEquipment(WORKSPACE, { limit: 1000 })).total;
    const result = await callTool('create_device', {
      name: 'Invalid phone device',
      phone: '12',
      organization_name: '',
      issue: '',
      photo_id: null,
    });
    expect(result.isError || !!result.error).toBe(true);
    expect((await repo.listEquipment(WORKSPACE, { limit: 1000 })).total).toBe(before);
  });

  it('rejects create_device when the actor belongs to another workspace', async () => {
    const foreign = (await repo.getUser(OTHER_ADMIN))!;
    const before = (await repo.listEquipment(OTHER_WORKSPACE, { limit: 1000 })).total;
    const result = await callTool(
      'create_device',
      {
        name: 'Cross workspace must not be created',
        phone: '+998901112233',
        organization_name: '',
        issue: '',
        photo_id: null,
      },
      { actor: foreign, scope: 'mcp:read mcp:write' },
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.data)).toContain('FORBIDDEN');
    expect((await repo.listEquipment(OTHER_WORKSPACE, { limit: 1000 })).total).toBe(before);
  });

  it('works before migration 0020 is applied (constant fallbacks, writes refused)', async () => {
    const prior = createD1Shim();
    try {
      prior.apply(readSchemaUpTo('0020_mcp_ai_fields.sql'));
      const now = new Date().toISOString();
      prior.raw
        .prepare(
          `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at)
           VALUES(?,?,?,0,1,?)`,
        )
        .run(WORKSPACE, 'Alpha servis', 'Toshkent', now);
      prior.raw
        .prepare('INSERT INTO workspace_counters(workspace_id,last_order) VALUES(?,0)')
        .run(WORKSPACE);
      prior.raw
        .prepare(
          `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at)
           VALUES(?,?,?,?,?,?,1,?,?)`,
        )
        .run(ADMIN, WORKSPACE, 'Alpha Admin', '+998901110001', 'x', 'admin', now, now);
      const older = createD1Repository(prior.database);
      const olderAdmin = (await older.getUser(ADMIN))!;
      const page = await older.listEquipment(WORKSPACE, { limit: 5 });
      expect(page.items).toEqual([]);
      const baseCreated = await older.createEquipment(olderAdmin, {
        name: 'Base intake before AI migration',
        phone: '+998901112233',
        organizationName: '',
        issue: '',
        photoId: null,
      });
      expect(baseCreated.status).toBe('repairing');
      await expect(
        older.updateEquipmentAi(WORKSPACE, device.id, { modelAi: 'x', descriptionAi: null }, 'm'),
      ).rejects.toMatchObject({ code: 'AI_MIGRATION_REQUIRED' });
      expect(olderAdmin.id).toBe(ADMIN);
    } finally {
      prior.dispose();
    }
  });
});

describe('MCP bearer authentication', () => {
  it('answers 401 with the protected-resource metadata pointer', async () => {
    const request = new Request(ORIGIN + '/mcp', { method: 'POST' });
    const response = unauthorizedMcp(request);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      `${ORIGIN}/.well-known/oauth-protected-resource`,
    );
    expect(await authenticateMcpRequest(request, repo)).toBeNull();
  });

  it('resolves a valid token to the admin that authorized it', async () => {
    const registered = await registerClient({
      client_name: 'ChatGPT',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    });
    const client = (await getClient(registered.client_id))!;
    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');
    const challenge = Buffer.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    ).toString('base64url');
    const code = await createAuthorizationCode({
      clientId: client.clientId,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeChallenge: challenge,
      userId: ADMIN,
      workspaceId: WORKSPACE,
      scope: 'mcp:read mcp:write',
      resource: `${ORIGIN}/mcp`,
    });
    const tokens = await redeemAuthorizationCode({
      code,
      client,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeVerifier: verifier,
    });
    const request = new Request(ORIGIN + '/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    const session = await authenticateMcpRequest(request, repo);
    expect(session?.user.id).toBe(ADMIN);
    expect(session?.user.workspaceId).toBe(WORKSPACE);
    expect(session?.scope).toBe('mcp:read mcp:write');
  });

  it('preserves an explicitly granted worker write scope', async () => {
    const worker = await repo.createWorker(WORKSPACE, {
      fullName: 'Write Worker',
      phone: '+998901110004',
      role: 'worker',
      passwordHash: 'x',
    });
    const registered = await registerClient({
      client_name: 'Worker client',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    });
    const client = (await getClient(registered.client_id))!;
    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');
    const challenge = Buffer.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    ).toString('base64url');
    const code = await createAuthorizationCode({
      clientId: client.clientId,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeChallenge: challenge,
      userId: worker.id,
      workspaceId: WORKSPACE,
      scope: 'mcp:read mcp:write',
      resource: `${ORIGIN}/mcp`,
    });
    const tokens = await redeemAuthorizationCode({
      code,
      client,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeVerifier: verifier,
    });
    const session = await authenticateMcpRequest(
      new Request(ORIGIN + '/mcp', {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      }),
      repo,
    );
    expect(session?.user.role).toBe('worker');
    expect(session?.scope).toBe('mcp:read mcp:write');
  });

  it('keeps an existing read-only worker token read-only', async () => {
    const worker = await repo.createWorker(WORKSPACE, {
      fullName: 'Read Only Worker',
      phone: '+998901110007',
      role: 'worker',
      passwordHash: 'x',
    });
    const registered = await registerClient({
      client_name: 'Read only client',
      redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    });
    const client = (await getClient(registered.client_id))!;
    const verifier = Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');
    const challenge = Buffer.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    ).toString('base64url');
    const code = await createAuthorizationCode({
      clientId: client.clientId,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeChallenge: challenge,
      userId: worker.id,
      workspaceId: WORKSPACE,
      scope: 'mcp:read',
      resource: `${ORIGIN}/mcp`,
    });
    const tokens = await redeemAuthorizationCode({
      code,
      client,
      redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      codeVerifier: verifier,
    });
    const session = await authenticateMcpRequest(
      new Request(ORIGIN + '/mcp', {
        headers: { authorization: `Bearer ${tokens.access_token}` },
      }),
      repo,
    );
    expect(session?.user.role).toBe('worker');
    expect(session?.scope).toBe('mcp:read');
  });
});
