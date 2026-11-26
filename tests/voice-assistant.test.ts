import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Equipment,
  EquipmentInput,
  OrganizationDirectory,
  User,
  Workspace,
} from '@/lib/types';
import type { Repository } from '@/lib/server/repository';
import {
  buildGeminiLiveSetup,
  buildGeminiLiveTokenConstraints,
  GEMINI_LIVE_FUNCTIONS,
} from '@/lib/voice-assistant';
import { createGeminiLiveSession, executeGeminiVoiceTool } from '@/lib/server/voice-assistant';

const directory: OrganizationDirectory = {
  districts: [
    { id: 'namangan-shahri', name: 'Namangan shahri' },
    { id: 'chust-tumani', name: 'Chust tumani' },
  ],
  institutions: [
    { id: 'NAM-001', districtId: 'namangan-shahri', name: 'Namangan shahar 1-son poliklinikasi' },
    { id: 'NAM-002', districtId: 'chust-tumani', name: 'Chust tuman tibbiyot birlashmasi' },
  ],
  saved: [
    {
      id: '57bd0e6a-5543-4f28-a89d-20833d50401d',
      districtId: 'namangan-shahri',
      name: 'Oldin saqlangan markaz',
    },
  ],
};
const user = { id: 'staff', workspaceId: 'workspace-a', role: 'worker' } as User;
const emptyDraft: EquipmentInput = {
  name: '',
  serialNumber: '',
  ownerName: '',
  phone: '',
  organizationName: '',
  organizationDistrictId: null,
  issue: '',
  photoId: null,
  photoIds: [],
  accessories: [],
};
const savedRecord = {
  id: '57bd0e6a-5543-4f28-a89d-20833d50401d',
  name: 'Mindray UZI apparati',
  phone: '+998901234567',
  orderNumber: '000042',
} as Equipment;

function makeRepository(overrides: Partial<Repository> = {}) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: true }) as Workspace),
    organizationDirectory: vi.fn(async () => directory),
    createEquipment: vi.fn(async () => savedRecord),
    ...overrides,
  } as unknown as Repository;
}

function toolRequest(
  name: string,
  args: Record<string, unknown> = {},
  draft: EquipmentInput = emptyDraft,
) {
  return { callId: 'function-call-1', name, args, draft };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gemini Live setup', () => {
  it('uses a configurable model, Uzbek instructions, workspace districts, and all six tools', () => {
    const setup = buildGeminiLiveSetup('gemini-test-live', directory);
    expect(setup.setup.model).toBe('models/gemini-test-live');
    expect(setup.setup.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(setup.setup.systemInstruction.parts[0].text).toContain('Faqat o‘zbek tilida');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('Namangan shahri');
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Bir gapni yoki tool natijasini ikki marta takrorlamang',
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Ixtiyoriy, lekin albatta so‘raladi',
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Imlo va tinish belgilariga e’tibor bering',
    );
    expect(setup.setup.systemInstruction.parts[0].text).toContain('T.T.B., S.V.P., O.P.P.');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('Ahmadjon Maxmudov Maksudovich');
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Foydalanuvchi “Qabul qilish” tugmasini bosmaguncha',
    );
    expect(setup.setup.inputAudioTranscription.languageCodes).toEqual(['uz-UZ']);
    expect(setup.setup.inputAudioTranscription.customVocabulary).toContain('Namangan shahri');
    expect(setup.setup.inputAudioTranscription.customVocabulary).toContain(
      'Namangan shahar 1-son poliklinikasi',
    );
    expect(setup.setup.inputAudioTranscription.customVocabulary.length).toBeLessThanOrEqual(1000);
    expect(setup.setup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs).toBe(800);
    expect(GEMINI_LIVE_FUNCTIONS.map((tool) => tool.name)).toEqual([
      'fill_field',
      'get_tumanlar',
      'get_tashkilotlar',
      'select_option',
      'confirm_and_submit',
      'report_missing_fields',
      'print_label',
    ]);
    expect(buildGeminiLiveTokenConstraints(setup)).toMatchObject({
      bidiGenerateContentSetup: {
        model: 'models/gemini-test-live',
        generationConfig: { responseModalities: ['AUDIO'] },
        tools: [{ googleSearch: {} }, { functionDeclarations: expect.any(Array) }],
        contextWindowCompression: expect.any(Object),
      },
    });
  });

  it('keeps the assistant disabled unless the workspace setting enables it', async () => {
    const repo = makeRepository({
      getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: false }) as Workspace),
    });
    await expect(createGeminiLiveSession(repo, user.workspaceId)).rejects.toMatchObject({
      status: 403,
      code: 'VOICE_ASSISTANT_DISABLED',
    });
    expect(repo.organizationDirectory).not.toHaveBeenCalled();
  });

  it('switches to the read-only workshop analytics persona in workspace mode', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'proxy');
    const result = await createGeminiLiveSession(makeRepository(), user.workspaceId, 'workspace');
    const instruction = result.setup.setup.systemInstruction.parts[0].text;
    expect(instruction).toContain('umumiy ustaxona AI yordamchisi');
    expect(result.setup.setup.tools[1].functionDeclarations).toHaveLength(11);
  });

  it('returns a proxy configuration without returning the long-lived API key', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-test-live');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'proxy');
    const repo = makeRepository();
    const result = await createGeminiLiveSession(repo, user.workspaceId);

    expect(result).toMatchObject({ transport: 'proxy', model: 'gemini-test-live' });
    expect(result).not.toHaveProperty('token');
    expect(JSON.stringify(result)).not.toContain('server-only-api-key-value');
    expect(repo.organizationDirectory).toHaveBeenCalledWith(user.workspaceId);
  });

  it('forces the secret-preserving proxy in production even if token transport is configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-test-live');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'token');

    const result = await createGeminiLiveSession(makeRepository(), user.workspaceId);

    expect(result).toMatchObject({ transport: 'proxy', model: 'gemini-test-live' });
    expect(result).not.toHaveProperty('token');
    expect(JSON.stringify(result)).not.toContain('server-only-api-key-value');
  });

  it('provisions a single-use token constrained to the configured Live tools for local dev', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-api-key-value');
    vi.stubEnv('GEMINI_LIVE_MODEL', 'gemini-test-live');
    vi.stubEnv('GEMINI_LIVE_TRANSPORT', 'token');
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ name: 'authTokens/one-use-token' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await createGeminiLiveSession(makeRepository(), user.workspaceId);
    const request = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(request.headers);
    const body = JSON.parse(String(request.body));

    expect(result.token).toBe('authTokens/one-use-token');
    expect(result.transport).toBe('token');
    expect(JSON.stringify(result)).not.toContain('server-only-api-key-value');
    expect(headers.get('x-goog-api-key')).toBe('server-only-api-key-value');
    expect(body.uses).toBe(1);
    expect(body.bidiGenerateContentSetup.model).toBe('models/gemini-test-live');
    expect(body.bidiGenerateContentSetup.tools[1].functionDeclarations).toHaveLength(7);
    expect(body.bidiGenerateContentSetup.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(body.bidiGenerateContentSetup.generationConfig.maxOutputTokens).toBe(320);
    expect(body.bidiGenerateContentSetup.tools[0]).toEqual({ googleSearch: {} });
    expect(body.bidiGenerateContentSetup.inputAudioTranscription.languageCodes).toEqual(['uz-UZ']);
    expect(body).not.toHaveProperty('liveConnectConstraints');
  });
});

describe('backend voice tools', () => {
  it('blocks tool requests when the workspace disables voice AI', async () => {
    const repo = makeRepository({
      getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: false }) as Workspace),
    });
    await expect(
      executeGeminiVoiceTool(repo, user, toolRequest('get_tumanlar')),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
    expect(repo.organizationDirectory).not.toHaveBeenCalled();
  });

  it('returns only real districts and the special unassigned option', async () => {
    const result = await executeGeminiVoiceTool(
      makeRepository(),
      user,
      toolRequest('get_tumanlar'),
    );
    expect(result.result?.tumanlar).toEqual([
      ...directory.districts,
      { id: '_other', name: 'Boshqa hudud / tumansiz' },
    ]);
  });

  it('requires the selected district before listing and selecting its organizations', async () => {
    const repo = makeRepository();
    const premature = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('get_tashkilotlar', { tuman_id: 'namangan-shahri' }),
    );
    expect(premature.ok).toBe(false);
    expect(premature.error).toContain('Avval select_option');

    const selectedDistrict = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('select_option', { field_name: 'tuman', option_id: 'namangan-shahri' }),
    );
    expect(selectedDistrict.event).toMatchObject({
      districtId: 'namangan-shahri',
      resetOrganization: true,
    });

    const selectedDraft = { ...emptyDraft, organizationDistrictId: 'namangan-shahri' };
    const sameDistrict = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'select_option',
        { field_name: 'tuman', option_id: 'namangan-shahri' },
        { ...selectedDraft, organizationName: 'Avvalgi muassasa' },
      ),
    );
    expect(sameDistrict.event).toMatchObject({ resetOrganization: false });
    const changedDistrict = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'select_option',
        { field_name: 'tuman', option_id: 'chust-tumani' },
        selectedDraft,
      ),
    );
    expect(changedDistrict.event).toMatchObject({ resetOrganization: true });
    const organizations = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('get_tashkilotlar', { tuman_id: 'namangan-shahri' }, selectedDraft),
    );
    expect(organizations.result?.tashkilotlar).toEqual([
      expect.objectContaining({ id: directory.saved[0].id, source: 'saved' }),
      expect.objectContaining({ id: 'NAM-001', source: 'directory' }),
    ]);

    const selectedOrganization = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'select_option',
        { field_name: 'tashkilot', option_id: 'NAM-001' },
        selectedDraft,
      ),
    );
    expect(selectedOrganization.event).toMatchObject({
      field: 'organizationName',
      value: 'Namangan shahar 1-son poliklinikasi',
      districtId: 'namangan-shahri',
    });
  });

  it('normalizes spoken local phone numbers and reports required values without saving', async () => {
    const repo = makeRepository();
    const name = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('fill_field', { field_name: 'apparat_nomi', value: 'Mindray UZI apparati' }),
    );
    const phone = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('fill_field', { field_name: 'telefon', value: '90 123 45 67' }),
    );
    expect(name.event).toMatchObject({ field: 'name', value: 'Mindray UZI apparati' });
    expect(phone.event).toMatchObject({ field: 'phone', value: '+998901234567' });

    const missing = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('report_missing_fields', {}, { ...emptyDraft, name: 'Mindray' }),
    );
    expect(missing.result).toMatchObject({
      ready: false,
      missingFields: [expect.objectContaining({ field: 'phone' })],
    });
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('rejects district-only submissions and stages valid data without writing to the repository', async () => {
    const repo = makeRepository();
    const districtOnly = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest(
        'confirm_and_submit',
        {},
        {
          ...emptyDraft,
          name: 'Mindray UZI apparati',
          phone: '+998901234567',
          organizationDistrictId: 'namangan-shahri',
        },
      ),
    );
    expect(districtOnly.ok).toBe(false);
    expect(districtOnly.result?.missingFields).toEqual([
      expect.objectContaining({ field: 'organizationName' }),
    ]);
    expect(repo.createEquipment).not.toHaveBeenCalled();

    const mismatchDraft: EquipmentInput = {
      ...emptyDraft,
      name: 'Mindray UZI apparati',
      phone: '+998901234567',
      organizationName: 'Namangan shahar 1-son poliklinikasi',
      organizationDistrictId: 'chust-tumani',
    };
    const mismatch = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('report_missing_fields', {}, mismatchDraft),
    );
    expect(mismatch.result).toMatchObject({
      ready: false,
      missingFields: [expect.objectContaining({ field: 'organizationName' })],
    });
    const rejectedMismatch = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('confirm_and_submit', {}, mismatchDraft),
    );
    expect(rejectedMismatch.ok).toBe(false);
    expect(rejectedMismatch.result?.missingFields).toEqual([
      expect.objectContaining({ field: 'organizationName' }),
    ]);
    expect(repo.createEquipment).not.toHaveBeenCalled();

    const ready: EquipmentInput = {
      ...emptyDraft,
      name: 'Mindray UZI apparati',
      phone: '+998901234567',
      organizationName: 'Namangan shahar 1-son poliklinikasi',
      organizationDistrictId: 'namangan-shahri',
      issue: 'Tasvir xira chiqyapti',
      accessories: ['UZI datchigi'],
    };
    const success = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('confirm_and_submit', {}, ready),
    );
    expect(success).toMatchObject({
      ok: true,
      result: {
        ready: true,
        requiresConfirmation: true,
        saved: false,
        qurilma: 'Mindray UZI apparati',
      },
    });
    expect(success).not.toHaveProperty('record');
    expect(success.result).not.toHaveProperty('xabar');
    // The model may only prepare a review; the form's explicit accept button
    // is the sole path that calls the repository.
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('prints the draft check only after explicit consent and never saves it', async () => {
    const repo = makeRepository();
    const ready: EquipmentInput = {
      ...emptyDraft,
      name: 'Mindray UZI apparati',
      phone: '+998901234567',
      ownerName: 'Bemor',
      organizationName: 'Namangan shahar 1-son poliklinikasi',
      organizationDistrictId: 'namangan-shahri',
      issue: 'Tasvir xira chiqyapti',
      accessories: [],
    };
    const denied = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('print_label', { confirm: false }, ready),
    );
    expect(denied.ok).toBe(false);

    const printed = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('print_label', { confirm: true }, ready),
    );
    expect(printed).toMatchObject({
      ok: true,
      result: {
        saqlangan: false,
        print: { shortId: 'YANGI', name: 'Mindray UZI apparati' },
      },
    });
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });
});
