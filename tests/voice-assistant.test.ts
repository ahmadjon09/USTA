import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Equipment, OrganizationDirectory, User, Workspace } from '@/lib/types';
import type { Repository } from '@/lib/server/repository';
import {
  VOICE_MODEL,
  VOICE_RESPONSE_SCHEMA,
  buildVoiceInstruction,
  capitalizeName,
  capitalizeNote,
  findOrderBySpokenNumber,
  normalizeOrderNumber,
} from '@/lib/voice-assistant';
import {
  executeVoiceCommand,
  requestVoiceAnswer,
  resetVoicePromptCache,
  resolveSpokenOrder,
  warmVoicePromptCache,
} from '@/lib/server/voice-assistant';

const directory: OrganizationDirectory = {
  districts: [
    { id: 'namangan-shahri', name: 'Namangan shahri' },
    { id: 'chust-tumani', name: 'Chust tumani' },
  ],
  institutions: [
    { id: 'NAM-001', districtId: 'namangan-shahri', name: 'Namangan shahar 1-son poliklinikasi' },
  ],
  saved: [],
};
const user = { id: 'staff', workspaceId: 'workspace-a', role: 'worker' } as User;
const device = {
  id: '57bd0e6a-5543-4f28-a89d-20833d50401d',
  name: 'Mindray UZI apparati',
  orderNumber: '000076',
  status: 'repairing',
  version: 3,
} as Equipment;
const audio = 'a'.repeat(2048);

function makeRepository(overrides: Partial<Repository> = {}) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: true }) as Workspace),
    organizationDirectory: vi.fn(async () => directory),
    listEquipment: vi.fn(async () => ({ items: [device], total: 1, page: 1, pageSize: 60 })),
    updateEquipment: vi.fn(async (_user: User, _id: string, patch: Record<string, unknown>) => ({
      ...device,
      ...patch,
    })),
    ...overrides,
  } as unknown as Repository;
}

function modelAnswer(overrides: Record<string, unknown> = {}) {
  return {
    transcript: 'Mindray apparati, telefon 90 123 45 67',
    reply: 'Ma’lumotlar qabul qilindi.',
    intent: 'add_equipment',
    fields: {},
    orderNumber: '',
    status: '',
    repairNote: '',
    missing: [],
    ...overrides,
  };
}

function stubGemini(answer: Record<string, unknown>, options: { cacheFails?: boolean } = {}) {
  const calls: { url: string; body: Record<string, any> }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}'));
    calls.push({ url, body });
    if (url.includes('/cachedContents')) {
      if (options.cacheFails) return new Response('{}', { status: 400 });
      return new Response(JSON.stringify({ name: 'cachedContents/abc' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }],
        usageMetadata: { cachedContentTokenCount: 100 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

function command(overrides: Record<string, unknown> = {}) {
  return {
    audio,
    mimeType: 'audio/webm;codecs=opus',
    screen: '?view=equipment',
    draft: { name: 'Mindray' },
    ...overrides,
  };
}

afterEach(() => {
  resetVoicePromptCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('push-to-talk prompt and normalization', () => {
  it('uses Gemini 3.1 Flash-Lite with a structured, cached static prompt', () => {
    const instruction = buildVoiceInstruction(directory);
    expect(VOICE_MODEL).toBe('gemini-3.1-flash-lite');
    expect(instruction).toContain('000076');
    expect(instruction).toContain('76-chi buyurtma');
    expect(instruction).toContain('INTENT DECISION');
    expect(instruction).toContain('capital letter');
    expect(instruction).toContain('Partial dictation must still open the intake form');
    expect(instruction).toContain('Namangan shahri');
    expect(VOICE_RESPONSE_SCHEMA.required).toContain('intent');
    expect(VOICE_RESPONSE_SCHEMA.properties.intent.enum).toContain('update_status');
  });

  it('resolves full, short and spoken order numbers without collisions', () => {
    expect(normalizeOrderNumber('000076')).toBe('000076');
    expect(normalizeOrderNumber('076')).toBe('000076');
    expect(normalizeOrderNumber('76-chi buyurtma')).toBe('000076');
    expect(normalizeOrderNumber('buyurtma yo‘q')).toBeNull();
    expect(findOrderBySpokenNumber([device], '76 chi raqam')).toBe(device);
    expect(findOrderBySpokenNumber([device], '77')).toBeNull();
  });

  it('capitalizes dictated names and notes', () => {
    expect(capitalizeName('mindray uzi apparati')).toBe('Mindray UZI Apparati');
    expect(capitalizeNote('ekran almashtirildi. plata kuygan')).toBe(
      'Ekran almashtirildi. Plata kuygan',
    );
  });
});

describe('Gemini generateContent transport', () => {
  it('caches the workspace prefix and reuses cachedContent on later requests', async () => {
    const calls = stubGemini(modelAnswer());
    const input = {
      model: VOICE_MODEL,
      apiKey: 'server-only-key',
      audio,
      mimeType: 'audio/webm;codecs=opus',
      directory,
      equipment: [device],
    };
    const first = await requestVoiceAnswer(input);
    // Cache creation is backgrounded so the utterance never waits for it.
    expect(first.cached).toBe(false);
    await warmVoicePromptCache();
    const second = await requestVoiceAnswer(input);

    expect(first.answer.intent).toBe('add_equipment');
    expect(second.cached).toBe(true);
    expect(calls[0].url).toContain('/cachedContents');
    expect(calls[0].url).toContain('/cachedContents');
    expect(calls[1].body.systemInstruction.parts[0].text).toContain('Namangan shahri');
    expect(calls).toHaveLength(3);
    expect(calls[2].body.cachedContent).toBe('cachedContents/abc');
    expect(calls[2].body.contents[0].parts.at(-1).inline_data.mime_type).toBe('audio/webm');
    expect(calls[2].body.generationConfig.responseJsonSchema).toEqual(VOICE_RESPONSE_SCHEMA);
    expect(calls[2].body.generationConfig.thinkingConfig.thinkingLevel).toBe('minimal');
    expect(calls[2].body.generationConfig.maxOutputTokens).toBe(512);
    expect(JSON.stringify(calls)).not.toContain('server-only-key');
  });

  it('falls back to the uncached prefix when cache creation is refused', async () => {
    const calls = stubGemini(modelAnswer(), { cacheFails: true });
    const result = await requestVoiceAnswer({
      model: VOICE_MODEL,
      apiKey: 'server-only-key',
      audio,
      mimeType: 'audio/mp4',
      directory,
      equipment: [device],
    });
    expect(result.cached).toBe(false);
    const generate = calls.find((call) => call.url.includes(':generateContent'));
    expect(generate?.body.systemInstruction.parts[0].text).toContain('Namangan shahri');
    expect(generate?.body.contents[0].parts[0].text).toContain('WORKSPACE DIRECTORY');
  });
});

describe('voice commands', () => {
  it('keeps the assistant disabled unless the workspace opts in', async () => {
    const repo = makeRepository({
      getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: false }) as Workspace),
    });
    await expect(executeVoiceCommand(repo, user, command())).rejects.toMatchObject({
      status: 403,
      code: 'VOICE_ASSISTANT_DISABLED',
    });
  });

  it('normalizes dictated intake fields without saving anything', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-key');
    stubGemini(
      modelAnswer({
        fields: {
          name: 'mindray uzi apparati',
          phone: '90 123 45 67',
          ownerName: 'ali valiyev',
          issue: 'ekran xira chiqyapti',
          accessories: ['uzi datchigi'],
          district: 'Namangan shahri',
          organizationName: 'Namangan shahar 1-son poliklinikasi',
        },
      }),
    );
    const repo = makeRepository();
    const result = await executeVoiceCommand(repo, user, command());

    expect(result.type).toBe('form');
    expect(result.formDraft).toMatchObject({
      name: 'Mindray UZI Apparati',
      phone: '+998901234567',
      ownerName: 'Ali Valiyev',
      issue: 'Ekran xira chiqyapti',
      organizationDistrictId: 'namangan-shahri',
      districtOptionId: 'namangan-shahri',
      organizationName: 'Namangan shahar 1-son poliklinikasi',
    });
    expect(result.formDraft?.accessories).toEqual(['UZI Datchigi']);
    expect(result.missing).toEqual([]);
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('opens the intake form even when the model labels a partial dictation as need_info', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-key');
    stubGemini(
      modelAnswer({
        intent: 'need_info',
        fields: { name: 'mindray uzi', phone: '901234567' },
        missing: ['issue'],
      }),
    );
    const result = await executeVoiceCommand(makeRepository(), user, command());
    expect(result.type).toBe('form');
    expect(result.formDraft).toMatchObject({
      name: 'Mindray UZI',
      phone: '+998901234567',
    });
    expect(result.missing).toContain('issue');
  });

  it('updates status from a short spoken order number with a clean note', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-key');
    stubGemini(
      modelAnswer({
        intent: 'update_status',
        transcript: '76 chi buyurtma tayyor, ekran almashtirildi',
        reply: '76 raqam tayyor qilindi.',
        orderNumber: '76-chi',
        status: 'ready',
        repairNote: 'ekran almashtirildi',
      }),
    );
    const repo = makeRepository();
    const result = await executeVoiceCommand(repo, user, command());

    expect(result.type).toBe('status');
    expect(result.equipment).toMatchObject({ orderNumber: '000076', status: 'ready' });
    expect(repo.updateEquipment).toHaveBeenCalledWith(user, device.id, {
      version: 3,
      status: 'ready',
      repairNote: 'Ekran almashtirildi',
    });
  });

  it('answers a status question without changing the device', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'server-only-key');
    stubGemini(
      modelAnswer({
        intent: 'status_query',
        orderNumber: '000076',
        reply: 'Holatni ayting.',
      }),
    );
    const repo = makeRepository();
    const result = await executeVoiceCommand(repo, user, command());
    expect(result.type).toBe('query');
    expect(result.reply).toContain('Ta’mirlanmoqda');
    expect(repo.updateEquipment).not.toHaveBeenCalled();
  });

  it('looks up orders outside the recent page', async () => {
    const repo = makeRepository({
      listEquipment: vi.fn(async () => ({ items: [device], total: 1, page: 1, pageSize: 32 })),
    });
    expect(await resolveSpokenOrder(repo, user.workspaceId, [], '076')).toBe(device);
    expect(repo.listEquipment).toHaveBeenLastCalledWith(user.workspaceId, {
      search: '76',
      limit: 32,
      sort: 'newest',
    });
  });
});
