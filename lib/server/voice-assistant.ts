import 'server-only';
import { z } from 'zod';
import type { Equipment, EquipmentStatus, OrganizationDirectory, User } from '@/lib/types';
import {
  VOICE_CACHE_TTL_SECONDS,
  VOICE_INTENTS,
  VOICE_MAX_AUDIO_BYTES,
  VOICE_MODEL,
  VOICE_RESPONSE_SCHEMA,
  VOICE_STATUSES,
  buildVoiceDynamicContext,
  buildVoiceInstruction,
  buildVoiceStaticContext,
  capitalizeName,
  capitalizeNote,
  districtIdFromSpeech,
  findOrderBySpokenNumber,
  normalizeOrderNumber,
  voiceAudioMime,
  type VoiceFieldDraft,
} from '@/lib/voice-assistant';
import { normalizeOrganizationName } from '@/lib/organization-directory';
import { phoneSchema } from '@/lib/validation';
import { assert } from './errors';
import type { Repository } from './repository';
import { runtimeEnv } from './env';

const GEMINI_V1BETA = 'https://generativelanguage.googleapis.com/v1beta';

const voiceCommandSchema = z
  .object({
    audio: z.string().min(32).max(Math.ceil((VOICE_MAX_AUDIO_BYTES * 4) / 3) + 32),
    mimeType: z.string().min(4).max(80),
    screen: z.string().max(120).optional(),
    draft: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type VoiceCommandInput = z.infer<typeof voiceCommandSchema>;

const modelAnswerSchema = z.object({
  transcript: z.string().max(4000).catch('').default(''),
  reply: z.string().max(800).catch('').default(''),
  intent: z.enum(VOICE_INTENTS).catch('answer').default('answer'),
  fields: z
    .object({
      name: z.string().max(160).optional(),
      phone: z.string().max(40).optional(),
      serialNumber: z.string().max(120).optional(),
      ownerName: z.string().max(120).optional(),
      organizationName: z.string().max(160).optional(),
      district: z.string().max(120).optional(),
      issue: z.string().max(2000).optional(),
      accessories: z.array(z.string().max(80)).max(20).optional(),
    })
    .catch({})
    .default({}),
  orderNumber: z.string().max(40).catch('').default(''),
  status: z.enum(VOICE_STATUSES).nullable().catch(null).default(null),
  repairNote: z.string().max(2000).catch('').default(''),
  missing: z.array(z.string().max(160)).max(10).catch([]).default([]),
});
type ModelAnswer = z.infer<typeof modelAnswerSchema>;

export interface VoiceCommandResult {
  ok: boolean;
  type: 'form' | 'status' | 'query' | 'message';
  reply: string;
  transcript: string;
  /** Prefill for the ordinary add-equipment form; never saved by the AI. */
  formDraft?: VoiceFieldDraft & { organizationDistrictId: string | null };
  missing?: string[];
  equipment?: { id: string; orderNumber: string; name: string; status: EquipmentStatus };
  /** Observability only: whether the static prompt came from Gemini's cache. */
  cached?: boolean;
  model?: string;
}

function safeModelName(value: unknown) {
  const model = typeof value === 'string' ? value.trim().replace(/^models\//, '') : '';
  return model && model.length <= 100 && /^[a-zA-Z0-9._-]+$/.test(model) ? model : VOICE_MODEL;
}

function statusLabel(status: EquipmentStatus) {
  const labels: Record<EquipmentStatus, string> = {
    repairing: 'Ta’mirlanmoqda',
    ready: 'Tayyor',
    unrepaired: 'Tuzatilmadi',
    returned: 'Topshirilgan',
  };
  return labels[status];
}

function publicError(error: unknown, apiKey: string) {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const clean = raw.replaceAll(apiKey, '[maxfiy]').replace(/\s+/g, ' ').trim().slice(0, 220);
  return clean || 'Gemini javob bermadi.';
}

function fingerprint(text: string) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

interface GeminiCache {
  name: string;
  expiresAt: number;
}
const promptCaches = new Map<string, GeminiCache>();
const pendingCaches = new Map<string, Promise<string | null>>();

/** Test-only isolation for the in-process cache registry. */
export function resetVoicePromptCache() {
  promptCaches.clear();
  pendingCaches.clear();
}

/** Wait for background cache creation (tests / warm-up only). */
export async function warmVoicePromptCache() {
  await Promise.all([...pendingCaches.values()]);
}

async function createPromptCache(input: {
  key: string;
  model: string;
  apiKey: string;
  instruction: string;
  staticContext: string;
  fetchImpl: typeof fetch;
}) {
  const { key, model, apiKey, instruction, staticContext, fetchImpl } = input;
  const now = Date.now();
  try {
    const response = await fetchImpl(`${GEMINI_V1BETA}/cachedContents`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        model: `models/${model}`,
        displayName: `usta-voice-${key}`,
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: 'user', parts: [{ text: staticContext }] }],
        ttl: `${VOICE_CACHE_TTL_SECONDS}s`,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const body = (await response.json()) as { name?: unknown };
    if (typeof body.name !== 'string' || !body.name) return null;
    const entry = { name: body.name, expiresAt: now + VOICE_CACHE_TTL_SECONDS * 1000 };
    promptCaches.set(key, entry);
    return entry.name;
  } catch {
    return null;
  }
}

/**
 * Gemini 3.1 Flash-Lite supports explicit cachedContent for generateContent and
 * implicit caching for repeated prefixes. Cache only the workspace-owned prefix
 * (instructions + directory); audio and current form state stay per-request.
 *
 * Cache creation must never sit in front of the user's utterance: the first
 * request sends the full prefix immediately and primes the cache in the
 * background, later requests reuse it. A refused cache is optional because the
 * same prefix is still eligible for implicit caching.
 */
export async function ensurePromptCache(input: {
  model: string;
  apiKey: string;
  instruction: string;
  staticContext: string;
  fetchImpl?: typeof fetch;
}) {
  const { model, instruction, staticContext } = input;
  const key = fingerprint(`${model}:${instruction}:${staticContext}`);
  const existing = promptCaches.get(key);
  if (existing && existing.expiresAt > Date.now() + 30_000) return existing.name;
  if (!pendingCaches.has(key)) {
    const pending = createPromptCache({
      key,
      model,
      apiKey: input.apiKey,
      instruction,
      staticContext,
      fetchImpl: input.fetchImpl ?? fetch,
    }).finally(() => pendingCaches.delete(key));
    pendingCaches.set(key, pending);
  }
  return null;
}

function parseModelAnswer(text: string): ModelAnswer {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned);
  } catch {
    // Malformed provider output must not turn into malformed form data.
    raw = {};
  }
  return modelAnswerSchema.parse(raw);
}

/** One push-to-talk utterance: inline audio in, one structured JSON answer out. */
export async function requestVoiceAnswer(input: {
  model: string;
  apiKey: string;
  audio: string;
  mimeType: string;
  directory: OrganizationDirectory;
  equipment: Pick<Equipment, 'orderNumber' | 'name' | 'status'>[];
  screen?: string;
  draft?: Record<string, unknown> | null;
  fetchImpl?: typeof fetch;
}): Promise<{ answer: ModelAnswer; cached: boolean }> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const mime = voiceAudioMime(input.mimeType);
  assert(mime, 415, 'Bu audio formati qo‘llab-quvvatlanmaydi.', 'VOICE_FORMAT_INVALID');
  assert(
    input.audio.length <= Math.ceil((VOICE_MAX_AUDIO_BYTES * 4) / 3) + 32,
    413,
    'Ovoz yozuvi juda katta. Qisqaroq gapiring.',
    'VOICE_TOO_LARGE',
  );

  const instruction = buildVoiceInstruction(input.directory);
  const staticContext = buildVoiceStaticContext(input.directory, input.equipment);
  const dynamicContext = buildVoiceDynamicContext({
    screen: input.screen,
    draft: input.draft,
  });
  const cachedContent = await ensurePromptCache({
    model: input.model,
    apiKey: input.apiKey,
    instruction,
    staticContext,
    fetchImpl,
  });

  const body: Record<string, unknown> = {
    contents: [
      {
        role: 'user',
        parts: [
          ...(cachedContent ? [] : [{ text: staticContext }]),
          { text: dynamicContext },
          { inline_data: { mime_type: mime, data: input.audio } },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: VOICE_RESPONSE_SCHEMA,
      maxOutputTokens: 512,
      // Minimal thinking keeps push-to-talk responses fast and cheap.
      thinkingConfig: { thinkingLevel: 'minimal' },
    },
  };
  if (cachedContent) body.cachedContent = cachedContent;
  else body.systemInstruction = { parts: [{ text: instruction }] };

  let response: Response;
  try {
    response = await fetchImpl(`${GEMINI_V1BETA}/models/${input.model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': input.apiKey },
      body: JSON.stringify(body),
    });
  } catch (error) {
    assert(false, 503, `Gemini xizmatiga ulanib bo‘lmadi: ${publicError(error, input.apiKey)}`, 'GEMINI_UNAVAILABLE');
  }
  if (!response.ok) {
    const details = await response.text().catch(() => '');
    await response.body?.cancel().catch(() => {});
    assert(
      false,
      503,
      `Gemini javob bermadi (HTTP ${response.status}): ${publicError(details, input.apiKey)}`,
      'GEMINI_REQUEST_FAILED',
    );
  }
  const payload = (await response.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  } | null;
  const generated =
    payload?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
  assert(generated.trim(), 502, 'Gemini bo‘sh javob qaytardi. Qayta urinib ko‘ring.', 'GEMINI_EMPTY_ANSWER');
  return { answer: parseModelAnswer(generated), cached: Boolean(cachedContent) };
}

async function requireVoiceAssistant(repo: Repository, workspaceId: string) {
  const workspace = await repo.getWorkspace(workspaceId);
  assert(
    workspace.voiceAssistantEnabled,
    403,
    'Ovozli AI yordamchi o‘chirilgan. Administrator uni sozlamalardan yoqishi mumkin.',
    'VOICE_ASSISTANT_DISABLED',
  );
}

function normalizeFormFields(
  fields: ModelAnswer['fields'],
  directory: OrganizationDirectory,
  modelMissing: string[],
): { draft: VoiceFieldDraft & { organizationDistrictId: string | null }; missing: string[] } {
  const district = fields.district?.trim() ?? '';
  const districtId = district ? districtIdFromSpeech(district, directory) : null;
  const organization = fields.organizationName?.trim() ?? '';
  const known = organization
    ? [...directory.saved, ...directory.institutions].find(
        (item) => normalizeOrganizationName(item.name) === normalizeOrganizationName(organization),
      )
    : null;

  const rawPhone = (fields.phone ?? '').trim();
  const phoneResult = rawPhone ? phoneSchema.safeParse(rawPhone) : null;
  const draft: VoiceFieldDraft & { organizationDistrictId: string | null } = {
    name: capitalizeName(fields.name ?? ''),
    phone: phoneResult?.success ? phoneResult.data : '',
    serialNumber: (fields.serialNumber ?? '').trim(),
    ownerName: capitalizeName(fields.ownerName ?? ''),
    organizationName: known ? known.name : capitalizeName(organization),
    district,
    districtOptionId: districtId,
    issue: capitalizeNote(fields.issue ?? ''),
    accessories: (fields.accessories ?? [])
      .map((item) => capitalizeName(item))
      .filter(Boolean),
    organizationDistrictId: districtId && districtId !== '_other' ? districtId : null,
  };
  const missing: string[] = [...modelMissing];
  if ((draft.name ?? '').length < 2) missing.unshift('apparat nomi');
  if (!draft.phone) missing.unshift('telefon raqami');
  return { draft, missing: [...new Set(missing)] };
}

/** Resolve a spoken number against this workspace, including short forms. */
export async function resolveSpokenOrder(
  repo: Repository,
  workspaceId: string,
  recent: Pick<Equipment, 'id' | 'orderNumber' | 'name' | 'status' | 'version'>[],
  spoken: unknown,
) {
  const inPage = findOrderBySpokenNumber(recent, spoken);
  if (inPage) return inPage;
  const digits = normalizeOrderNumber(spoken)?.replace(/^0+(?=\d)/, '');
  if (!digits) return null;
  const found = await repo.listEquipment(workspaceId, { search: digits, limit: 32, sort: 'newest' });
  return findOrderBySpokenNumber(found.items, digits);
}

/** Validate audio, call Gemini once, then apply the requested action server-side. */
export async function executeVoiceCommand(
  repo: Repository,
  user: User,
  rawRequest: unknown,
): Promise<VoiceCommandResult> {
  await requireVoiceAssistant(repo, user.workspaceId);
  const input = voiceCommandSchema.parse(rawRequest);
  const env = runtimeEnv();
  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  assert(
    apiKey.length >= 10,
    503,
    'Ovozli AI ulanmagan. Serverda GEMINI_API_KEY sozlang.',
    'GEMINI_NOT_CONFIGURED',
  );
  const model = safeModelName(env.GEMINI_MODEL ?? VOICE_MODEL);
  const directory = await repo.organizationDirectory(user.workspaceId);
  const recent = await repo.listEquipment(user.workspaceId, { limit: 60, sort: 'newest' });
  const { answer, cached } = await requestVoiceAnswer({
    model,
    apiKey,
    audio: input.audio,
    mimeType: input.mimeType,
    directory,
    equipment: recent.items,
    screen: input.screen,
    draft: input.draft ?? null,
  });
  const common = { transcript: answer.transcript, cached, model };
  // A weak model answer must not prevent the intake form from opening when the
  // user actually dictated device details. Any recognized field is enough.
  const hasIntakeData = Object.values(answer.fields).some((value) =>
    Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.trim().length > 0,
  );
  const intent =
    hasIntakeData &&
    answer.intent !== 'update_status' &&
    answer.intent !== 'status_query'
      ? 'add_equipment'
      : answer.intent;

  if (intent === 'add_equipment') {
    if (!hasIntakeData) {
      return {
        ok: true,
        type: 'message',
        reply: 'Qurilma ma’lumotlarini ayting: nomi va telefon raqami kerak.',
        ...common,
      };
    }
    const { draft, missing } = normalizeFormFields(answer.fields, directory, answer.missing);
    const reply =
      missing.length > 0
        ? `${answer.reply || 'Qurilma ma’lumotlarining bir qismi yetishmayapti.'} Yetishmayotgani: ${missing.join(', ')}.`
        : answer.reply || 'Ma’lumotlar tayyor. Formani tekshirib, qabul qiling.';
    return {
      ok: true,
      type: 'form',
      reply: capitalizeNote(reply),
      formDraft: draft,
      missing,
      ...common,
    };
  }

  if (intent === 'update_status' || intent === 'status_query') {
    const equipment = await resolveSpokenOrder(repo, user.workspaceId, recent.items, answer.orderNumber);
    if (!equipment) {
      return {
        ok: false,
        type: 'query',
        reply: answer.orderNumber
          ? `${normalizeOrderNumber(answer.orderNumber) ?? answer.orderNumber} raqamli buyurtma topilmadi. Raqamni qayta ayting.`
          : 'Buyurtma raqamini ayting, masalan 76 yoki 000076.',
        ...common,
      };
    }
    const current: EquipmentStatus = equipment.status;
    if (intent === 'status_query') {
      return {
        ok: true,
        type: 'query',
        reply: `${equipment.orderNumber} raqamli qurilma holati: ${statusLabel(current)}.`,
        equipment: {
          id: equipment.id,
          orderNumber: equipment.orderNumber,
          name: equipment.name,
          status: current,
        },
        ...common,
      };
    }
    if (!answer.status) {
      return {
        ok: false,
        type: 'query',
        reply: 'Qanday holatga o‘zgartirishni ayting: tayyor, tuzatilmadi yoki topshirildi.',
        ...common,
      };
    }
    const next: EquipmentStatus = answer.status;
    const note = capitalizeNote(answer.repairNote);
    const updated = await repo.updateEquipment(user, equipment.id, {
      version: equipment.version,
      status: next,
      ...(note ? { repairNote: note } : {}),
    });
    return {
      ok: true,
      type: 'status',
      reply: answer.reply || `${updated.orderNumber} raqamli qurilma holati ${statusLabel(next)} ga o‘zgartirildi.`,
      equipment: {
        id: updated.id,
        orderNumber: updated.orderNumber,
        name: updated.name,
        status: updated.status,
      },
      ...common,
    };
  }

  return {
    ok: true,
    type: 'message',
    reply: capitalizeNote(answer.reply || 'Meni tushunmadim. Nima qilish kerakligini ayting.'),
    ...common,
  };
}
