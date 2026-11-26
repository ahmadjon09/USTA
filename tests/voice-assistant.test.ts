import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Equipment, OrganizationDirectory, User, Workspace } from '@/lib/types';
import type { Repository } from '@/lib/server/repository';
import {
  buildGeminiLiveSetup,
  buildGeminiLiveTokenConstraints,
  DEFAULT_GEMINI_LIVE_MODEL,
  GEMINI_LIVE_FUNCTIONS,
  GEMINI_LIVE_SYSTEM_PROMPT,
  normalizeOrderNo,
} from '@/lib/voice-assistant';
import { createGeminiLiveSession, executeGeminiVoiceTool } from '@/lib/server/voice-assistant';

const directory: OrganizationDirectory = {
  districts: [
    { id: 'namangan-shahri', name: 'Namangan shahri' },
    { id: 'chust-tumani', name: 'Chust tumani' },
  ],
  institutions: [],
  saved: [],
};
const user = { id: 'staff', workspaceId: 'workspace-a', role: 'worker' } as User;
const equipment = {
  id: '57bd0e6a-5543-4f28-a89d-20833d50401d',
  name: 'Mindray UZI apparati',
  status: 'repairing',
  phone: '+998901234567',
  orderNumber: '000078',
} as Equipment;

function makeRepository(overrides: Partial<Repository> = {}) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: true }) as Workspace),
    findByOrderNumber: vi.fn(async (_workspaceId: string, orderNumber: string) =>
      orderNumber === equipment.orderNumber ? equipment : null,
    ),
    findByCode: vi.fn(),
    organizationDirectory: vi.fn(async () => directory),
    createEquipment: vi.fn(),
    updateEquipment: vi.fn(),
    ...overrides,
  } as unknown as Repository;
}

function toolRequest(
  name: string,
  args: Record<string, unknown> = {},
  activeOrderToken?: string | null,
) {
  return {
    callId: 'function-call-1',
    name,
    args,
    ...(activeOrderToken !== undefined ? { activeOrderToken } : {}),
  };
}

async function openOrderToken(repo: Repository) {
  const result = await executeGeminiVoiceTool(
    repo,
    user,
    toolRequest('open_order', { order_no: '78' }),
  );
  const token = result.event?.activeOrderToken;
  if (!result.ok || typeof token !== 'string')
    throw new Error('open_order did not issue an active-order token');
  return token;
}

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'voice-assistant-test-secret-with-at-least-thirty-two-bytes');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('order number normalization', () => {
  it.each(['78', '078', '000078'])('pads %s to the six-digit display width', (value) => {
    expect(normalizeOrderNo(value)).toBe('000078');
  });

  it.each(['yetmish sakkiz', 'nol nol yetmish sakkiz', 'nol nol nol nol yetmish sakkiz'])(
    'normalizes spoken Uzbek number %s deterministically',
    (value) => expect(normalizeOrderNo(value)).toBe('000078'),
  );

  it('keeps numbers above the six-digit minimum width and rejects invalid or overflowing values', () => {
    expect(normalizeOrderNo('1000000')).toBe('1000000');
    expect(normalizeOrderNo('9223372036854775807')).toBe('9223372036854775807');
    expect(normalizeOrderNo('0')).toBeNull();
    expect(normalizeOrderNo('9223372036854775808')).toBeNull();
    expect(normalizeOrderNo('buyurtma')).toBeNull();
  });
});

describe('single-agent Gemini Live setup', () => {
  it('uses one short Uzbek prompt, exactly three blocking order-scoped tools, and audio-only config', () => {
    const setup = buildGeminiLiveSetup(DEFAULT_GEMINI_LIVE_MODEL, 'opaque-resume-handle');
    expect(setup.setup.model).toBe('models/gemini-3.8-live');
    expect(setup.setup.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(setup.setup.generationConfig.maxOutputTokens).toBe(160);
    expect(setup.setup.systemInstruction.parts[0].text).toBe(GEMINI_LIVE_SYSTEM_PROMPT);
    expect(GEMINI_LIVE_SYSTEM_PROMPT).toContain('Yangi qurilma qo‘shamizmi yoki mavjud buyurtma');
    expect(GEMINI_LIVE_SYSTEM_PROMPT).toContain('faqat aniq “ha”');
    expect(GEMINI_LIVE_FUNCTIONS.map((tool) => tool.name)).toEqual([
      'open_order',
      'update_device',
      'add_device',
    ]);
    expect(GEMINI_LIVE_FUNCTIONS.every((tool) => tool.behavior === 'BLOCKING')).toBe(true);
    expect(setup.setup.tools).toHaveLength(1);
    expect(setup.setup.tools[0].functionDeclarations).toHaveLength(3);
    expect(setup.setup.sessionResumption).toEqual({ handle: 'opaque-resume-handle' });
    expect(setup.setup.contextWindowCompression).toEqual({
      triggerTokens: 25_000,
      slidingWindow: { targetTokens: 8_000 },
    });
    expect(setup.setup.realtimeInputConfig.automaticActivityDetection).toMatchObject({
      disabled: false,
      startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
      endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
      prefixPaddingMs: 150,
      silenceDurationMs: 700,
    });
    expect(setup.setup).not.toHaveProperty('thinkingConfig');
    expect(setup.setup).not.toHaveProperty('enableAffectiveDialog');
    expect(setup.setup).not.toHaveProperty('proactivity');
    expect(setup.setup).not.toHaveProperty('inputAudioTranscription');
    expect(setup.setup).not.toHaveProperty('outputAudioTranscription');
    expect(buildGeminiLiveTokenConstraints(setup).bidiGenerateContentSetup).toEqual(setup.setup);
  });

  it('blocks session creation unless the workspace setting enables the assistant', async () => {
    const repo = makeRepository({
      getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: false }) as Workspace),
    });
    await expect(createGeminiLiveSession(repo, user.workspaceId)).rejects.toMatchObject({
      status: 403,
      code: 'VOICE_ASSISTANT_DISABLED',
    });
    expect(repo.findByOrderNumber).not.toHaveBeenCalled();
  });

  it('returns a server-proxied session config without exposing the API key', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-3.8-live');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'proxy');
    const result = await createGeminiLiveSession(makeRepository(), user.workspaceId);

    expect(result).toMatchObject({ transport: 'proxy', model: 'gemini-3.8-live' });
    expect(result).not.toHaveProperty('token');
    expect(JSON.stringify(result)).not.toContain('server-only-api-key-value');
  });

  it('rejects an unsupported model override instead of silently switching models', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-3.1-flash-live-preview');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'proxy');
    await expect(createGeminiLiveSession(makeRepository(), user.workspaceId)).rejects.toMatchObject(
      {
        status: 503,
        code: 'GEMINI_MODEL_INVALID',
      },
    );
  });

  it('forces the authenticated proxy in production regardless of local transport configuration', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'token');
    const result = await createGeminiLiveSession(makeRepository(), user.workspaceId);
    expect(result.transport).toBe('proxy');
    expect(result).not.toHaveProperty('token');
  });

  it('provisions a one-use dev token constrained to the exact three-tool setup', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-3.8-live');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'token');
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ name: 'authTokens/one-use-token' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await createGeminiLiveSession(
      makeRepository(),
      user.workspaceId,
      'resume-token',
    );
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(String(request.body));

    expect(result).toMatchObject({ transport: 'token', token: 'authTokens/one-use-token' });
    expect(body.uses).toBe(1);
    expect(body.bidiGenerateContentSetup.model).toBe('models/gemini-3.8-live');
    expect(body.bidiGenerateContentSetup.tools[0].functionDeclarations).toHaveLength(3);
    expect(body.bidiGenerateContentSetup.sessionResumption).toEqual({ handle: 'resume-token' });
    expect(body.bidiGenerateContentSetup.generationConfig).toMatchObject({
      responseModalities: ['AUDIO'],
      maxOutputTokens: 160,
    });
    expect(body).not.toHaveProperty('liveConnectConstraints');
  });
});

describe('server-side order tools', () => {
  it('normalizes then performs one exact workspace-scoped order lookup', async () => {
    const repo = makeRepository();
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('open_order', { order_no: '78' }),
    );

    expect(repo.findByOrderNumber).toHaveBeenCalledExactlyOnceWith('workspace-a', '000078');
    expect(repo.findByCode).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      result: { ok: true },
      event: {
        type: 'open_equipment',
        eventId: 'function-call-1',
        equipmentId: equipment.id,
        orderNo: equipment.orderNumber,
        activeOrderToken: expect.any(String),
      },
    });
  });

  it('returns not-found without scanning or trying another order', async () => {
    const repo = makeRepository({ findByOrderNumber: vi.fn(async () => null) });
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('open_order', { order_no: '999999' }),
    );
    expect(result).toEqual({ ok: false, error: 'ORDER_NOT_FOUND' });
    expect(repo.findByOrderNumber).toHaveBeenCalledExactlyOnceWith('workspace-a', '999999');
    expect(repo.findByCode).not.toHaveBeenCalled();
  });

  it('rejects invalid order numbers before touching the repository', async () => {
    const repo = makeRepository();
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('open_order', { order_no: '0' }),
    );
    expect(result).toEqual({ ok: false, error: 'INVALID_ORDER_NO' });
    expect(repo.findByOrderNumber).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation and a successfully opened matching active order to stage updates', async () => {
    const repo = makeRepository();
    const args = {
      order_no: '78',
      status: 'ready',
      repair_note: 'Elektr ta’minoti tiklandi',
      confirmed: true,
    };

    const unconfirmed = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('update_device', { ...args, confirmed: false }, 'unused-token'),
    );
    expect(unconfirmed).toEqual({ ok: false, error: 'CONFIRMATION_REQUIRED' });
    expect(repo.findByOrderNumber).not.toHaveBeenCalled();

    const missingActive = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('update_device', args),
    );
    expect(missingActive).toEqual({ ok: false, error: 'ACTIVE_ORDER_REQUIRED' });
    expect(repo.findByOrderNumber).not.toHaveBeenCalled();

    const mismatch = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('update_device', args, 'forged-active-order-token'),
    );
    expect(mismatch).toEqual({ ok: false, error: 'ACTIVE_ORDER_MISMATCH' });
    expect(repo.findByOrderNumber).toHaveBeenCalledOnce();
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('binds the active-order proof to the user who opened the order', async () => {
    const repo = makeRepository();
    const activeOrderToken = await openOrderToken(repo);
    const otherUser = { ...user, id: 'another-staff-member' } as User;
    const result = await executeGeminiVoiceTool(
      repo,
      otherUser,
      toolRequest(
        'update_device',
        {
          order_no: '78',
          status: 'ready',
          repair_note: 'Elektr ta’minoti tiklandi',
          confirmed: true,
        },
        activeOrderToken,
      ),
    );

    expect(result).toEqual({ ok: false, error: 'ACTIVE_ORDER_MISMATCH' });
    expect(repo.findByOrderNumber).toHaveBeenCalledTimes(2);
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('stages a confirmed status and non-empty repair note without writing to storage', async () => {
    const repo = makeRepository();
    const activeOrderToken = await openOrderToken(repo);
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'update_device',
        {
          order_no: '000078',
          status: 'unrepaired',
          repair_note: 'Kerakli detal topilmadi',
          confirmed: true,
        },
        activeOrderToken,
      ),
    );
    expect(result).toEqual({
      ok: true,
      result: { staged: true },
      event: {
        type: 'update_equipment',
        eventId: 'function-call-1',
        equipmentId: equipment.id,
        orderNo: equipment.orderNumber,
        status: 'unrepaired',
        repairNote: 'Kerakli detal topilmadi',
      },
    });
    expect(repo.updateEquipment).not.toHaveBeenCalled();
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('requires a repair description even for status-only changes', async () => {
    const repo = makeRepository();
    const activeOrderToken = await openOrderToken(repo);
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'update_device',
        { order_no: '78', status: 'ready', repair_note: '   ', confirmed: true },
        activeOrderToken,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'REPAIR_NOTE_REQUIRED' });
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('stages a validated new-device intake draft only after explicit confirmation', async () => {
    const repo = makeRepository();
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('add_device', {
        confirmed: true,
        device: {
          name: 'Mindray UZI apparati',
          phone: '+998 90 123 45 67',
          serialNumber: 'UZ-78',
          ownerName: 'Akmal Karimov',
          districtName: '',
          organizationName: '',
          issue: 'Tasvir xira chiqyapti',
          accessories: ['UZI datchigi'],
        },
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      result: { staged: true },
      event: {
        type: 'add_device',
        eventId: 'function-call-1',
        device: {
          name: 'Mindray UZI apparati',
          phone: '+998901234567',
          serialNumber: 'UZ-78',
          ownerName: 'Akmal Karimov',
          organizationDistrictId: null,
          issue: 'Tasvir xira chiqyapti',
          accessories: ['UZI datchigi'],
        },
      },
    });
    expect(repo.organizationDirectory).not.toHaveBeenCalled();
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('rejects unconfirmed, invalid-phone and unresolvable district drafts without writing', async () => {
    const repo = makeRepository();
    const device = {
      name: 'Printer',
      phone: '+998901234567',
      districtName: '',
      organizationName: '',
      issue: '',
      accessories: [],
    };
    expect(
      await executeGeminiVoiceTool(
        repo,
        user,
        toolRequest('add_device', { device, confirmed: false }),
      ),
    ).toEqual({ ok: false, error: 'CONFIRMATION_REQUIRED' });
    expect(
      await executeGeminiVoiceTool(
        repo,
        user,
        toolRequest('add_device', {
          device: { ...device, phone: 'not a phone' },
          confirmed: true,
        }),
      ),
    ).toEqual({ ok: false, error: 'INVALID_PHONE' });
    expect(
      await executeGeminiVoiceTool(
        repo,
        user,
        toolRequest('add_device', {
          device: {
            ...device,
            phone: '+998901234567',
            districtName: 'Noma’lum tuman',
            organizationName: 'Klinika',
          },
          confirmed: true,
        }),
      ),
    ).toEqual({ ok: false, error: 'DISTRICT_NOT_FOUND' });
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('resolves only an exact named district and requires its organization', async () => {
    const repo = makeRepository();
    const args = {
      confirmed: true,
      device: {
        name: 'UZI apparati',
        phone: '+998901234567',
        districtName: 'Namangan shahri',
        organizationName: '1-son poliklinika',
        issue: '',
        accessories: [],
      },
    };
    const result = await executeGeminiVoiceTool(repo, user, toolRequest('add_device', args));
    expect(result).toMatchObject({
      ok: true,
      event: {
        device: { organizationDistrictId: 'namangan-shahri' },
      },
    });
    expect(repo.organizationDirectory).toHaveBeenCalledExactlyOnceWith('workspace-a');

    const missingOrganization = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('add_device', {
        ...args,
        device: { ...args.device, organizationName: '' },
      }),
    );
    expect(missingOrganization).toEqual({ ok: false, error: 'ORGANIZATION_REQUIRED' });
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('keeps tool access behind the workspace feature gate', async () => {
    const repo = makeRepository({
      getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: false }) as Workspace),
    });
    await expect(
      executeGeminiVoiceTool(repo, user, toolRequest('open_order', { order_no: '78' })),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
    expect(repo.findByOrderNumber).not.toHaveBeenCalled();
  });
});
