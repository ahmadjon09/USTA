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
import {
  createGeminiLiveSession,
  executeGeminiVoiceTool,
  normalizeVoiceOrderNumber,
} from '@/lib/server/voice-assistant';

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
const handoverRecord = {
  ...savedRecord,
  orderNumber: '000076',
  status: 'ready',
  ownerName: 'Ali Valiyev',
  repairNote: '',
  unrepairedAt: null,
  receipts: [],
  receiptId: null,
} as Equipment;
const emptyHandoverDraft = {
  equipmentId: handoverRecord.id,
  repaired: false,
  unrepaired: false,
  returned: false,
  returnedAnswered: false,
  repairNote: '',
  receiptIds: [],
  requireHandoverPhoto: false,
};

function makeRepository(overrides: Partial<Repository> = {}) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: true }) as Workspace),
    organizationDirectory: vi.fn(async () => directory),
    createEquipment: vi.fn(async () => savedRecord),
    findByCode: vi.fn(async (_workspaceId: string, code: string) =>
      code === handoverRecord.orderNumber ? handoverRecord : null,
    ),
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

function handoverRequest(
  name: string,
  args: Record<string, unknown> = {},
  draft: Record<string, unknown> = emptyHandoverDraft,
) {
  return { callId: 'function-call-2', name, args, flow: 'handover', draft };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Gemini Live setup', () => {
  it('text-only rejim, kuchaytirilgan VAD va barcha tool’lar bilan sozlanadi', () => {
    const setup = buildGeminiLiveSetup('gemini-test-live', directory);
    expect(setup.setup.model).toBe('models/gemini-test-live');
    // Ovozli javob butunlay o'chirilgan — xarajat manbasi yo'q.
    expect(setup.setup.generationConfig.responseModalities).toEqual(['TEXT']);
    expect(setup.setup.generationConfig).not.toHaveProperty('speechConfig');
    expect(setup.setup).not.toHaveProperty('outputAudioTranscription');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('faqat matn');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('ask_field');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('choose_flow');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('open_order');
    expect(setup.setup.systemInstruction.parts[0].text).toContain('Namangan shahri');
    expect(setup.setup.systemInstruction.parts[0].text).toContain(
      'Foydalanuvchi “Qabul qilish” tugmasini bosmaguncha',
    );
    expect(setup.setup.inputAudioTranscription.languageCodes).toEqual(['uz-UZ']);
    expect(setup.setup.inputAudioTranscription.customVocabulary).toContain('Namangan shahri');
    expect(setup.setup.inputAudioTranscription.customVocabulary).toContain(
      'Namangan shahar 1-son poliklinikasi',
    );
    expect(setup.setup.inputAudioTranscription.customVocabulary.length).toBeLessThanOrEqual(1000);
    // Shovqinbegina ovozga sezgirlik pasaytirilgan, sukunat uzunroq.
    expect(setup.setup.realtimeInputConfig.automaticActivityDetection).toMatchObject({
      startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
      endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
      silenceDurationMs: 1200,
    });
    expect(setup.setup.realtimeInputConfig.activityHandling).toBe('NO_INTERRUPTION');
    // Uzun sessiya: ulanish ~10 daqiqada yopilganda oqim davom etishi kerak.
    expect(setup.setup.sessionResumption).toEqual({});
    expect(setup.setup.contextWindowCompression).toEqual({ slidingWindow: {} });
    expect(GEMINI_LIVE_FUNCTIONS.map((tool) => tool.name)).toEqual([
      'choose_flow',
      'ask_field',
      'open_order',
      'fill_field',
      'fill_handover_field',
      'get_tumanlar',
      'get_tashkilotlar',
      'select_option',
      'confirm_and_submit',
      'report_missing_fields',
    ]);
    expect(buildGeminiLiveTokenConstraints(setup)).toMatchObject({
      bidiGenerateContentSetup: {
        model: 'models/gemini-test-live',
        generationConfig: { responseModalities: ['TEXT'] },
        tools: [{ functionDeclarations: expect.any(Array) }],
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
    expect(body.bidiGenerateContentSetup.tools[0].functionDeclarations).toHaveLength(10);
    expect(body.bidiGenerateContentSetup.generationConfig.responseModalities).toEqual(['TEXT']);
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
    // The model may only prepare a review; the form's explicit accept button
    // is the sole path that calls the repository.
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });
});

describe('order raqamini normalizatsiya qilish', () => {
  it('turlicha aytilgan raqamni 6 xonali formatga keltiradi', () => {
    expect(normalizeVoiceOrderNumber('76')).toBe('000076');
    expect(normalizeVoiceOrderNumber('076')).toBe('000076');
    expect(normalizeVoiceOrderNumber('000076')).toBe('000076');
    expect(normalizeVoiceOrderNumber(' 76 ')).toBe('000076');
    expect(normalizeVoiceOrderNumber('00-76')).toBe('000076');
    expect(normalizeVoiceOrderNumber('0')).toBe('000000');
    expect(normalizeVoiceOrderNumber('123456')).toBe('123456');
  });

  it("bo'sh yoki 6 xonadan uzun raqamni rad etadi", () => {
    expect(normalizeVoiceOrderNumber('')).toBeNull();
    expect(normalizeVoiceOrderNumber('abc')).toBeNull();
    expect(normalizeVoiceOrderNumber('1234567')).toBeNull();
  });
});

describe('topshirish oqimi toolari', () => {
  it('open_order raqamni normalizatsiya qilib buyurtmani topadi', async () => {
    const repo = makeRepository();
    const result = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('open_order', { order_number: '76' }),
    );
    expect(repo.findByCode).toHaveBeenCalledWith(user.workspaceId, '000076');
    expect(result.ok).toBe(true);
    expect(result.event).toMatchObject({
      type: 'order_opened',
      id: handoverRecord.id,
      orderNumber: '000076',
    });
    expect(result.result).toMatchObject({
      orderNumber: '000076',
      holati: 'tuzatildi',
      returned: false,
      hasHandoverPhoto: false,
    });
  });

  it("topilmagan yoki yaroqsiz raqamda modelga qayta so'rash xabari qaytadi", async () => {
    const repo = makeRepository();
    const missing = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('open_order', { order_number: '999' }),
    );
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('000999');
    expect(missing.error).toContain('topilmadi');
    const invalid = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('open_order', { order_number: '1234567' }),
    );
    expect(invalid.ok).toBe(false);
  });

  it('fill_handover_field holat, izoh va topshirilganlikni yozadi', async () => {
    const repo = makeRepository();
    const fixed = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', { field_name: 'holati', value: 'tayyor' }),
    );
    expect(fixed.event).toMatchObject({ field: 'holati', value: 'tuzatildi' });
    const unfixed = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', { field_name: 'holati', value: 'ishlamayapti' }),
    );
    expect(unfixed.event).toMatchObject({ field: 'holati', value: 'tuzatilmadi' });
    const badCondition = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', { field_name: 'holati', value: 'bilmadim' }),
    );
    expect(badCondition.ok).toBe(false);

    const note = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', {
        field_name: 'tamir_izohi',
        value: 'Ekran almashtirildi',
      }),
    );
    expect(note.event).toMatchObject({ field: 'repairNote', value: 'Ekran almashtirildi' });

    const handed = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', { field_name: 'egasiga_topshirildimi', value: 'ha' }),
    );
    expect(handed.event).toMatchObject({ field: 'returned', value: true });
    const notYet = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', {
        field_name: 'egasiga_topshirildimi',
        value: "yo'q",
      }),
    );
    expect(notYet.event).toMatchObject({ field: 'returned', value: false });
    const badAnswer = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_handover_field', {
        field_name: 'egasiga_topshirildimi',
        value: 'keyin',
      }),
    );
    expect(badAnswer.ok).toBe(false);
  });

  it('report_missing_fields qolgan maydonlarni tartib bilan qaytaradi', async () => {
    const repo = makeRepository();
    const empty = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('report_missing_fields'),
    );
    expect(empty.result?.ready).toBe(false);
    expect((empty.result?.missingFields as { field: string }[]).map((item) => item.field)).toEqual([
      'holati',
      'tamir_izohi',
      'egasiga_topshirildimi',
    ]);

    const answered = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest(
        'report_missing_fields',
        {},
        {
          ...emptyHandoverDraft,
          repaired: true,
          repairNote: 'Ekran almashtirildi',
          returned: true,
          returnedAnswered: true,
          requireHandoverPhoto: true,
        },
      ),
    );
    expect(answered.result?.ready).toBe(false);
    expect(answered.result?.missingFields).toEqual([
      expect.objectContaining({ field: 'topshirish_rasmi', optional: false }),
    ]);

    const complete = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest(
        'report_missing_fields',
        {},
        {
          ...emptyHandoverDraft,
          repaired: true,
          returned: true,
          returnedAnswered: true,
          requireHandoverPhoto: true,
          receiptIds: ['57bd0e6a-5543-4f28-a89d-20833d50401d'],
        },
      ),
    );
    // Ixtiyoriy izoh bo'sh, lekin majburiylar to'la — saqlashga tayyor.
    expect(complete.result?.ready).toBe(true);
    expect(complete.result?.missingFields).toEqual([
      expect.objectContaining({ field: 'tamir_izohi', optional: true }),
    ]);
  });

  it("confirm_and_submit majburiylarsiz rad etadi, to'liq holatda tasdiqlashga tayyorlaydi", async () => {
    const repo = makeRepository();
    const premature = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('confirm_and_submit'),
    );
    expect(premature.ok).toBe(false);
    expect(premature.result?.missingFields).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'holati' })]),
    );

    const bothOutcomes = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest(
        'confirm_and_submit',
        {},
        {
          ...emptyHandoverDraft,
          repaired: true,
          unrepaired: true,
          returnedAnswered: true,
        },
      ),
    );
    expect(bothOutcomes.ok).toBe(false);

    const ready = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest(
        'confirm_and_submit',
        {},
        {
          ...emptyHandoverDraft,
          repaired: true,
          returned: true,
          returnedAnswered: true,
          requireHandoverPhoto: true,
          receiptIds: ['57bd0e6a-5543-4f28-a89d-20833d50401d'],
        },
      ),
    );
    expect(ready).toMatchObject({
      ok: true,
      result: { ready: true, requiresConfirmation: true, saved: false },
    });
    expect(repo.createEquipment).not.toHaveBeenCalled();
  });

  it('oqimlar aralashib ketmaydi va UI amallari serverda bajarilmaydi', async () => {
    const repo = makeRepository();
    const handoverInIntake = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('fill_handover_field', { field_name: 'holati', value: 'tuzatildi' }),
    );
    expect(handoverInIntake.ok).toBe(false);
    const intakeInHandover = await executeGeminiVoiceTool(
      repo,
      user,
      handoverRequest('fill_field', { field_name: 'name', value: 'UZI' }),
    );
    expect(intakeInHandover.ok).toBe(false);
    const uiTool = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('ask_field', { field_name: 'holati' }),
    );
    expect(uiTool.ok).toBe(false);
    const flowTool = await executeGeminiVoiceTool(
      repo,
      user,
      toolRequest('choose_flow', { flow: 'topshirish' }),
    );
    expect(flowTool.ok).toBe(false);
  });
});
