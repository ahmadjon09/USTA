import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readSchema } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { createD1Repository } from '@/lib/server/d1-repository';
import { createMcpServer } from '@/lib/server/mcp/server';
import { authenticateMcpRequest } from '@/lib/server/mcp/auth';
import {
  createAuthorizationCode,
  getClient,
  redeemAuthorizationCode,
  registerClient,
} from '@/lib/server/oauth';
import type { D1Database } from '@/lib/server/env';
import type { User } from '@/lib/types';

/**
 * To‘liq huquqli MCP: rol pariteti, atributsiya/audit, ta’mir tafsiloti
 * shartlari, qoldiq, arxiv, ChatGPT rasm yuklashi va ulanishni uzish.
 * Haqiqiy D1 (SQLite) + haqiqiy MCP transporti orqali (tests/mcp.test.ts kabi).
 */

const WORKSPACE = 'aaaaaaaa-2222-4222-8222-aaaaaaaaaaaa';
const ADMIN = 'a2a2a2a2-2222-4222-8222-a2a2a2a2a2a2';
const ORIGIN = 'https://xolt.uz';
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/wFh1VChAAAAAElFTkSuQmCC';
const PNG_BYTES = new Uint8Array(Buffer.from(PNG_BASE64, 'base64'));

let shim: ReturnType<typeof createD1Shim>;
let db: D1Database;
let repo: ReturnType<typeof createD1Repository>;
let admin: User;
let usta: User;

async function rpc(
  payload: unknown,
  options: { scope?: string; actor?: User; clientId?: string } = {},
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
    clientId: options.clientId ?? 'mcp-test-client',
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
  options: { scope?: string; actor?: User; clientId?: string } = {},
) {
  const response = await rpc(
    { jsonrpc: '2.0', id: nextId++, method: 'tools/call', params: { name, arguments: args } },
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
  };
}

afterEach(() => vi.unstubAllGlobals());
afterAll(() => shim?.dispose());

describe('MCP to‘liq huquq: rollar, ta’mir, rasm, arxiv', () => {
  beforeAll(async () => {
    shim = createD1Shim();
    db = shim.database;
    shim.apply(readSchema());
    const now = new Date().toISOString();
    for (const statement of [
      `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES
        ('${WORKSPACE}','Alpha servis','Toshkent',0,1,'${now}')`,
      `INSERT INTO workspace_counters(workspace_id,last_order) VALUES('${WORKSPACE}',0)`,
      `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES
        ('${ADMIN}','${WORKSPACE}','Alpha Admin','+998901110011','x','admin',1,'${now}','${now}')`,
    ])
      await db.prepare(statement).run();
    repo = createD1Repository(db);
    admin = (await repo.getUser(ADMIN))!;
    usta = await repo.createWorker(WORKSPACE, {
      fullName: 'Usta Karimov',
      phone: '+998901110012',
      role: 'worker',
      passwordHash: 'x',
    });
  });

  it('get_app_context rolga mos huquqlarni ko‘rsatadi', async () => {
    const asUsta = await callTool('get_app_context', {}, { actor: usta });
    expect(asUsta.isError).toBe(false);
    const ustaText = JSON.stringify(asUsta.data);
    expect(ustaText).toContain('usta');
    expect(ustaText).toContain('repairing');

    const asAdmin = await callTool('get_app_context', {}, { actor: admin });
    const adminText = JSON.stringify(asAdmin.data);
    expect(adminText).toContain('admin');
    // Admin konteksti usta kontekstidan kengroq (masalan xodimlar boshqaruvi)
    expect(adminText.length).toBeGreaterThanOrEqual(ustaText.length);
  });

  it('yangi qurilmada yetishmagan maydonlarning BARCHASINI bitta javobda so‘raydi', async () => {
    const result = await callTool('create_device', {}, { actor: usta });
    expect(result.isError).toBe(true);
    const body = JSON.stringify(result.data);
    expect(body).toContain('MISSING_FIELDS');
    expect(body).toContain('name');
    expect(body).toContain('phone');
    expect(body).toContain('issue');
  });

  it('usta qurilma yaratadi: atributsiya va audit source=mcp bilan yoziladi', async () => {
    const created = await callTool(
      'create_device',
      {
        name: 'HP LaserJet Pro',
        phone: '+998907654321',
        issue: '', // noma’lum — bo‘sh yuborish ruxsat etiladi, o‘ylab topilmaydi
        serial_number: 'SN-FULL-1',
      },
      { actor: usta },
    );
    expect(created.isError).toBe(false);
    const device = created.data.device as unknown as {
      id: string;
      accepted_by: { id: string; full_name: string } | null;
      accepted_by_name: string | null;
    };
    expect(device.accepted_by?.id).toBe(usta.id);
    expect(device.accepted_by_name).toBe('Usta Karimov');

    const audit = await repo.listAudit(WORKSPACE, {
      source: 'mcp',
      entityId: device.id,
      action: 'equipment.created',
    });
    expect(audit.items).toHaveLength(1);
    expect(audit.items[0].actorId).toBe(usta.id);
    expect(audit.items[0].clientName).toBe('ChatGPT');
    expect(audit.items[0].clientId).toBe('mcp-test-client');
  });

  it('faqat o‘qish scope bilan yozib bo‘lmaydi', async () => {
    const result = await callTool(
      'create_device',
      { name: 'Sony TV', phone: '+998907654322', issue: 'Ekranda chiziq' },
      { actor: usta, scope: 'mcp:read' },
    );
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.data)).toContain('FORBIDDEN');
  });

  it('usta admin amallarini qila olmaydi, lekin AI qoralama yoza oladi', async () => {
    const created = await callTool(
      'create_device',
      { name: 'Lenovo ThinkPad', phone: '+998907654323', issue: 'Yuklanmayapti' },
      { actor: usta },
    );
    const id = (created.data.device as unknown as { id: string }).id;

    // Qoralama — usta yozadi (web pariteti)
    const draft = await callTool(
      'update_device_ai',
      { id, model_ai: 'Lenovo T480', description_ai: 'Qora noutbuk, batareya bor.' },
      { actor: usta },
    );
    expect(draft.isError).toBe(false);

    // Tasdiqlash/rad etish — faqat admin
    const approve = await callTool('approve_ai_suggestion', { id }, { actor: usta });
    expect(approve.isError).toBe(true);
    expect(JSON.stringify(approve.data)).toContain('FORBIDDEN');

    const workers = await callTool('list_workers', {}, { actor: usta });
    expect(workers.isError).toBe(true);
    expect(JSON.stringify(workers.data)).toContain('FORBIDDEN');

    const settings = await callTool('get_workspace_settings', {}, { actor: usta });
    expect(settings.isError).toBe(true);
    expect(JSON.stringify(settings.data)).toContain('FORBIDDEN');

    // Admin tasdiqlaydi
    const approved = await callTool('approve_ai_suggestion', { id }, { actor: admin });
    expect(approved.isError).toBe(false);
  });

  it('ta’mir tafsiloti majburiy: savolsiz "ready" bo‘lmaydi; qoldiq kamayadi; tarix saqlanadi', async () => {
    // Qism: avval ro‘yxatga, keyin admin qoldiq+narx beradi
    const remembered = await callTool('remember_spare_parts', { names: ['Ekran moduli'] }, { actor: usta });
    expect(remembered.isError).toBe(false);
    const parts = (await repo.spareParts(WORKSPACE)) as unknown as { id: string; name: string }[];
    const ekran = parts.find((part) => part.name === 'Ekran moduli')!;
    const forbidden = await callTool(
      'update_spare_part',
      { id: ekran.id, stock_quantity: 5, price: 150000 },
      { actor: usta },
    );
    expect(forbidden.isError).toBe(true);
    expect(JSON.stringify(forbidden.data)).toContain('FORBIDDEN');
    const updated = await callTool(
      'update_spare_part',
      { id: ekran.id, stock_quantity: 5, price: 150000 },
      { actor: admin },
    );
    expect(updated.isError).toBe(false);

    const created = await callTool(
      'create_device',
      { name: 'Samsung A52', phone: '+998907654324', issue: 'Ekran sinib ketgan' },
      { actor: usta },
    );
    const id = (created.data.device as unknown as { id: string }).id;

    // Savolsiz tayyor deb belgilab bo‘lmaydi
    const bare = await callTool('set_device_status', { id, status: 'ready' }, { actor: usta });
    expect(bare.isError).toBe(true);
    expect(JSON.stringify(bare.data)).toContain('REPAIR_DETAILS_REQUIRED');
    expect((await repo.getEquipment(WORKSPACE, id))!.status).toBe('repairing');

    // To‘liq javob bilan: qoldiq 5 → 3
    const done = await callTool(
      'set_device_status',
      {
        id,
        status: 'ready',
        repair_fixed: 'Ekran moduli almashtirildi, sensor tekshirildi.',
        repair_parts: [{ name: 'Ekran moduli', quantity: 2, price: 150000 }],
        repair_notes: 'Mijozga tekshirib topshirildi.',
      },
      { actor: usta },
    );
    expect(done.isError).toBe(false);
    const after = (await repo.spareParts(WORKSPACE)).find((part) => part.id === ekran.id)!;
    expect(after.stockQuantity).toBe(3);

    let device = await repo.getEquipment(WORKSPACE, id, { includeArchived: true });
    expect(device!.status).toBe('ready');
    expect((device!.repairEntries ?? []).length ?? device!.repairEntries!.length).toBe(1);
    expect(device!.repairEntries![0].actorId).toBe(usta.id);
    expect(device!.repairEntries![0].source).toBe('mcp');
    expect(device!.repairEntries![0].parts[0]).toMatchObject({ name: 'Ekran moduli', quantity: 2 });

    // Takroriy ta’mir: YANGI yozuv, eskisi qoladi
    const again = await callTool(
      'record_repair_entry',
      {
        id,
        outcome: 'repaired',
        repair_fixed: 'Batareya tutqichi almashtirildi.',
        repair_no_parts: true,
      },
      { actor: usta },
    );
    expect(again.isError).toBe(false);
    device = await repo.getEquipment(WORKSPACE, id, { includeArchived: true });
    expect(device!.repairEntries!.length).toBe(2);
  });

  it('arxiv: usta arxivlaydi, oddiy ro‘yxatdan tushadi, get_device orqali ko‘rinadi, qaytariladi', async () => {
    const created = await callTool(
      'create_device',
      { name: 'Arxiv qurilmasi', phone: '+998907654325', issue: 'Tashxis' },
      { actor: usta },
    );
    const id = (created.data.device as unknown as { id: string }).id;

    const archived = await callTool('archive_device', { id }, { actor: usta });
    expect(archived.isError).toBe(false);

    const listed = await callTool('list_devices', { limit: 50 }, { actor: usta });
    expect(JSON.stringify(listed.data)).not.toContain(id);

    const detail = await callTool('get_device', { id }, { actor: usta });
    expect(detail.isError).toBe(false);
    expect((detail.data as unknown as { archived_at: string | null }).archived_at).toBeTruthy();

    const restored = await callTool('unarchive_device', { id }, { actor: usta });
    expect(restored.isError).toBe(false);
    const row = await repo.getEquipment(WORKSPACE, id, { includeArchived: true });
    expect(row!.archivedAt ?? null).toBeNull();
  });

  it('ChatGPT rasmlari: yuklab olish, saqlash, SSRF va tur tekshiruvi', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } })),
    );
    const withPhoto = await callTool(
      'create_device',
      {
        name: 'Rasmli qurilma',
        phone: '+998907654326',
        issue: 'Kamera ishlamaydi',
        images: [
          {
            download_url: 'https://files.oaiusercontent.com/file/photo1',
            file_id: 'file-photo-1',
            mime_type: 'image/png',
            file_name: 'photo.png',
          },
        ],
      },
      { actor: usta },
    );
    expect(withPhoto.isError).toBe(false);
    const device = withPhoto.data.device as unknown as { id: string; photos_count: number };
    expect(device.photos_count).toBe(1);

    // Qo‘shimcha topshirish rasmi
    const attached = await callTool(
      'attach_device_images',
      {
        id: device.id,
        kind: 'receipt',
        images: [
          {
            download_url: 'https://files.oaiusercontent.com/file/receipt1',
            file_id: 'file-receipt-1',
            mime_type: 'image/png',
          },
        ],
      },
      { actor: usta },
    );
    expect(attached.isError).toBe(false);
    const row = await repo.getEquipment(WORKSPACE, device.id, { includeArchived: true });
    expect(row!.receipts?.length).toBe(1);
    expect(row!.photos?.length).toBe(1);

    // SSRF: xususiy manzil rad etiladi, qurilma yaratilmaydi
    const evil = await callTool(
      'create_device',
      {
        name: 'Yomon rasm',
        phone: '+998907654327',
        issue: 'x',
        images: [
          { download_url: 'https://127.0.0.1/internal.png', file_id: 'file-evil', mime_type: 'image/png' },
        ],
      },
      { actor: usta },
    );
    expect(evil.isError).toBe(true);
    expect(JSON.stringify(evil.data)).toContain('INVALID_FILE_URL');

    // Tur mos kelmasa (PNG bayt, JPEG deyilgan) — rad etiladi
    const mismatch = await callTool(
      'attach_device_images',
      {
        id: device.id,
        kind: 'equipment',
        images: [
          {
            download_url: 'https://files.oaiusercontent.com/file/photo2',
            file_id: 'file-photo-2',
            mime_type: 'image/jpeg',
          },
        ],
      },
      { actor: usta },
    );
    expect(mismatch.isError).toBe(true);
    expect(JSON.stringify(mismatch.data)).toContain('INVALID_FILE_TYPE');
  });

  it('o‘chirish: avval preview, tasdiqsiz o‘chmaydi, tasdiq bilan o‘chadi', async () => {
    const created = await callTool(
      'create_device',
      { name: 'O‘chirladigan qurilma', phone: '+998907654328', issue: 'Tekshiruv' },
      { actor: usta },
    );
    const id = (created.data.device as unknown as { id: string }).id;

    const preview = await callTool('delete_device', { id }, { actor: usta });
    expect(preview.isError).toBe(false);
    expect((preview.data as unknown as { confirmation_required: boolean }).confirmation_required).toBe(true);
    expect(await repo.getEquipment(WORKSPACE, id, { includeArchived: true })).toBeTruthy();

    const done = await callTool('delete_device', { id, confirm: true }, { actor: usta });
    expect(done.isError).toBe(false);
    expect(await repo.getEquipment(WORKSPACE, id, { includeArchived: true })).toBeNull();
  });

  it('disconnect_mcp tokenlarni darhol bekor qiladi', async () => {
    const registered = await registerClient({
      client_name: 'Disconnect test client',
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
      userId: usta.id,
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
    const before = await authenticateMcpRequest(
      new Request(ORIGIN + '/mcp', { headers: { authorization: `Bearer ${tokens.access_token}` } }),
      repo,
    );
    expect(before?.user.id).toBe(usta.id);

    const dropped = await callTool(
      'disconnect_mcp',
      { all_clients: true },
      { actor: usta, clientId: client.clientId },
    );
    expect(dropped.isError).toBe(false);

    const after = await authenticateMcpRequest(
      new Request(ORIGIN + '/mcp', { headers: { authorization: `Bearer ${tokens.access_token}` } }),
      repo,
    );
    expect(after).toBeNull();
  });
});
