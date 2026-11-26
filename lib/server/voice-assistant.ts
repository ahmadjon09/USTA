import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import type { Equipment, User } from '@/lib/types';
import {
  buildGeminiLiveSetup,
  buildGeminiLiveTokenConstraints,
  DEFAULT_GEMINI_LIVE_ENDPOINT,
  DEFAULT_GEMINI_LIVE_MODEL,
  DEFAULT_GEMINI_TOKEN_ENDPOINT,
  GEMINI_LIVE_FUNCTIONS,
  normalizeOrderNo,
} from '@/lib/voice-assistant';
import { normalizeAccessoryList } from '@/lib/accessories';
import { normalizeSearch } from '@/lib/search-normalize';
import { phoneSchema, equipmentSchema } from '@/lib/validation';
import { assert } from './errors';
import type { Repository } from './repository';
import { runtimeEnv } from './env';

const toolRequestSchema = z
  .object({
    callId: z.string().min(1).max(160),
    name: z.enum(GEMINI_LIVE_FUNCTIONS.map((item) => item.name) as [string, ...string[]]),
    args: z.record(z.string(), z.unknown()).default({}),
    /** Signed server-issued proof that open_order succeeded for this equipment. */
    activeOrderToken: z.string().min(1).max(4096).nullable().optional(),
  })
  .strict();

const orderArgsSchema = z.object({ order_no: z.string().trim().min(1).max(128) }).strict();
const updateArgsSchema = z
  .object({
    order_no: z.string().trim().min(1).max(128),
    status: z.enum(['repairing', 'ready', 'unrepaired', 'returned']),
    repair_note: z.string().max(2000),
    confirmed: z.boolean(),
  })
  .strict();
const optionalText = (max: number) => z.string().max(max).optional().default('');
const addDeviceArgsSchema = z
  .object({
    device: z
      .object({
        name: z.string().trim().min(2).max(160),
        phone: z.string().trim().min(1).max(30),
        serialNumber: optionalText(120),
        ownerName: optionalText(120),
        districtName: optionalText(120),
        organizationName: optionalText(160),
        issue: optionalText(2000),
        accessories: z.array(z.string().max(80)).max(20).optional().default([]),
      })
      .strict(),
    confirmed: z.boolean(),
  })
  .strict();

export type VoiceToolResult = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  /** Local UI command only. It is deliberately omitted from Gemini tool responses. */
  event?: Record<string, unknown>;
};

export async function requireVoiceAssistantEnabled(repo: Repository, workspaceId: string) {
  const workspace = await repo.getWorkspace(workspaceId);
  assert(
    workspace.voiceAssistantEnabled,
    403,
    'Ovozli AI yordamchi o‘chirilgan. Administrator uni sozlamalardan yoqishi mumkin.',
    'VOICE_ASSISTANT_DISABLED',
  );
}

function safeLiveEndpoint(value: unknown) {
  const endpoint =
    typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_GEMINI_LIVE_ENDPOINT;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    assert(false, 503, 'Gemini Live endpoint noto‘g‘ri sozlangan.', 'GEMINI_ENDPOINT_INVALID');
  }
  assert(
    parsed.protocol === 'wss:' &&
      parsed.hostname === 'generativelanguage.googleapis.com' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.hash &&
      !parsed.search,
    503,
    'Gemini Live endpoint xavfsiz emas. Google Live API manzilini tekshiring.',
    'GEMINI_ENDPOINT_INVALID',
  );
  return parsed.toString();
}

/** Create one scoped Live session. The long-lived Gemini key stays server-side. */
export async function createGeminiLiveSession(
  repo: Repository,
  workspaceId: string,
  resumptionHandle?: string | null,
): Promise<{
  transport: 'proxy' | 'token';
  model: string;
  endpoint: string;
  setup: ReturnType<typeof buildGeminiLiveSetup>;
  token?: string;
}> {
  await requireVoiceAssistantEnabled(repo, workspaceId);
  const env = runtimeEnv();
  const apiKey = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  assert(
    apiKey.length >= 10,
    503,
    'Ovozli AI ulanmagan. Serverda GEMINI_API_KEY sozlang.',
    'GEMINI_NOT_CONFIGURED',
  );

  const configuredModel =
    typeof env.GEMINI_LIVE_MODEL === 'string' && env.GEMINI_LIVE_MODEL.trim()
      ? env.GEMINI_LIVE_MODEL.trim().replace(/^models\//, '')
      : DEFAULT_GEMINI_LIVE_MODEL;
  assert(
    configuredModel === DEFAULT_GEMINI_LIVE_MODEL,
    503,
    'Faqat gemini-3.8-live modeli qo‘llanadi.',
    'GEMINI_MODEL_INVALID',
  );
  const model = DEFAULT_GEMINI_LIVE_MODEL;
  const endpoint = safeLiveEndpoint(env.GEMINI_LIVE_ENDPOINT ?? DEFAULT_GEMINI_LIVE_ENDPOINT);
  const cloudflareWorker = env.ASSETS !== undefined || env.WORKER_SELF_REFERENCE !== undefined;
  const transport =
    process.env.NODE_ENV === 'production' ||
    cloudflareWorker ||
    env.GEMINI_LIVE_TRANSPORT === 'proxy'
      ? 'proxy'
      : 'token';
  const setup = buildGeminiLiveSetup(model, resumptionHandle);

  // Production and Cloudflare Worker runtimes always use the authenticated,
  // same-origin relay. Token transport remains available only for local dev.
  if (transport === 'proxy') return { transport, model, endpoint, setup };

  const tokenEndpoint =
    typeof env.GEMINI_LIVE_TOKEN_ENDPOINT === 'string' && env.GEMINI_LIVE_TOKEN_ENDPOINT.trim()
      ? env.GEMINI_LIVE_TOKEN_ENDPOINT.trim()
      : DEFAULT_GEMINI_TOKEN_ENDPOINT;
  let tokenUrl: URL;
  try {
    tokenUrl = new URL(tokenEndpoint);
  } catch {
    assert(false, 503, 'Gemini token endpoint noto‘g‘ri sozlangan.', 'GEMINI_ENDPOINT_INVALID');
  }
  assert(
    tokenUrl.protocol === 'https:' &&
      tokenUrl.hostname === 'generativelanguage.googleapis.com' &&
      !tokenUrl.username &&
      !tokenUrl.password &&
      !tokenUrl.search &&
      !tokenUrl.hash,
    503,
    'Gemini token endpoint xavfsiz emas.',
    'GEMINI_ENDPOINT_INVALID',
  );

  let response: Response;
  try {
    response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(Date.now() + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(Date.now() + 60_000).toISOString(),
        ...buildGeminiLiveTokenConstraints(setup),
      }),
    });
  } catch {
    assert(
      false,
      503,
      'Gemini Live xizmatiga ulanib bo‘lmadi. Tarmoqni tekshiring.',
      'GEMINI_UNAVAILABLE',
    );
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    assert(
      false,
      503,
      'Gemini Live sessiyasi ochilmadi. API kaliti va model sozlamasini tekshiring.',
      'GEMINI_SESSION_FAILED',
    );
  }
  const result = (await response.json().catch(() => null)) as { name?: unknown } | null;
  assert(
    typeof result?.name === 'string' && result.name.length > 0,
    503,
    'Gemini Live qisqa muddatli token qaytarmadi.',
    'GEMINI_SESSION_FAILED',
  );
  return { transport, model, endpoint, setup, token: result.name };
}

function toolFailure(error: string): VoiceToolResult {
  return { ok: false, error };
}

function voiceOrderSigningKey() {
  const secret = runtimeEnv().AUTH_SECRET;
  assert(
    typeof secret === 'string' && secret.length >= 32,
    503,
    'AUTH_SECRET xavfsiz sozlanmagan',
    'AUTH_NOT_CONFIGURED',
  );
  return new TextEncoder().encode(secret);
}

async function signActiveOrder(user: User, equipment: Equipment) {
  return new SignJWT({
    workspaceId: user.workspaceId,
    equipmentId: equipment.id,
    orderNo: equipment.orderNumber,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuer('xolt')
    .setAudience('xolt-voice-order')
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(voiceOrderSigningKey());
}

async function activeOrderTokenMatches(
  token: string | null | undefined,
  user: User,
  equipment: Equipment,
) {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, voiceOrderSigningKey(), {
      algorithms: ['HS256'],
      issuer: 'xolt',
      audience: 'xolt-voice-order',
    });
    return (
      payload.sub === user.id &&
      payload.workspaceId === user.workspaceId &&
      payload.equipmentId === equipment.id &&
      payload.orderNo === equipment.orderNumber
    );
  } catch {
    return false;
  }
}

function isEquipmentStatus(value: unknown): value is Equipment['status'] {
  return (
    value === 'repairing' || value === 'ready' || value === 'unrepaired' || value === 'returned'
  );
}

/** Execute one of the three order-scoped tools; this function never writes. */
export async function executeGeminiVoiceTool(
  repo: Repository,
  user: User,
  rawRequest: unknown,
): Promise<VoiceToolResult> {
  await requireVoiceAssistantEnabled(repo, user.workspaceId);
  const request = toolRequestSchema.parse(rawRequest);
  const { name, args } = request;

  if (name === 'open_order') {
    const parsed = orderArgsSchema.safeParse(args);
    if (!parsed.success) return toolFailure('INVALID_ORDER_NO');
    const orderNo = normalizeOrderNo(parsed.data.order_no);
    if (!orderNo) return toolFailure('INVALID_ORDER_NO');
    const equipment = await repo.findByOrderNumber(user.workspaceId, orderNo);
    if (!equipment) return toolFailure('ORDER_NOT_FOUND');
    if (!isEquipmentStatus(equipment.status)) return toolFailure('INVALID_ORDER_STATUS');
    const activeOrderToken = await signActiveOrder(user, equipment);
    return {
      ok: true,
      result: { ok: true },
      event: {
        type: 'open_equipment',
        eventId: request.callId,
        equipmentId: equipment.id,
        orderNo: equipment.orderNumber,
        activeOrderToken,
      },
    };
  }

  if (name === 'update_device') {
    const parsed = updateArgsSchema.safeParse(args);
    if (!parsed.success) return toolFailure('INVALID_UPDATE');
    if (parsed.data.confirmed !== true) return toolFailure('CONFIRMATION_REQUIRED');
    if (!request.activeOrderToken) return toolFailure('ACTIVE_ORDER_REQUIRED');
    const orderNo = normalizeOrderNo(parsed.data.order_no);
    if (!orderNo) return toolFailure('INVALID_ORDER_NO');
    const equipment = await repo.findByOrderNumber(user.workspaceId, orderNo);
    if (!equipment) return toolFailure('ORDER_NOT_FOUND');
    if (!(await activeOrderTokenMatches(request.activeOrderToken, user, equipment)))
      return toolFailure('ACTIVE_ORDER_MISMATCH');
    if (!isEquipmentStatus(equipment.status)) return toolFailure('INVALID_ORDER_STATUS');
    const repairNote = parsed.data.repair_note.trim();
    if (!repairNote) return toolFailure('REPAIR_NOTE_REQUIRED');
    return {
      ok: true,
      result: { staged: true },
      event: {
        type: 'update_equipment',
        eventId: request.callId,
        equipmentId: equipment.id,
        orderNo: equipment.orderNumber,
        status: parsed.data.status,
        repairNote,
      },
    };
  }

  if (name === 'add_device') {
    const parsed = addDeviceArgsSchema.safeParse(args);
    if (!parsed.success) return toolFailure('INVALID_DEVICE');
    if (parsed.data.confirmed !== true) return toolFailure('CONFIRMATION_REQUIRED');
    const input = parsed.data.device;
    const organizationDistrictId = input.districtName.trim()
      ? await resolveDistrictId(repo, user.workspaceId, input.districtName)
      : null;
    if (organizationDistrictId === false) return toolFailure('DISTRICT_NOT_FOUND');
    const phone = phoneSchema.safeParse(input.phone);
    if (!phone.success) return toolFailure('INVALID_PHONE');
    const accessories = normalizeAccessoryList(input.accessories);
    const equipment = equipmentSchema.safeParse({
      name: input.name,
      phone: phone.data,
      serialNumber: input.serialNumber,
      ownerName: input.ownerName,
      organizationName: input.organizationName,
      organizationDistrictId,
      issue: input.issue,
      photoId: null,
      accessories,
    });
    if (!equipment.success) return toolFailure('INVALID_DEVICE');
    if (organizationDistrictId && !equipment.data.organizationName.trim())
      return toolFailure('ORGANIZATION_REQUIRED');
    return {
      ok: true,
      result: { staged: true },
      event: { type: 'add_device', eventId: request.callId, device: equipment.data },
    };
  }

  return toolFailure('UNSUPPORTED_TOOL');
}

async function resolveDistrictId(
  repo: Repository,
  workspaceId: string,
  districtName: string,
): Promise<string | null | false> {
  const key = normalizeSearch(districtName);
  if (!key) return null;
  const directory = await repo.organizationDirectory(workspaceId);
  const matches = directory.districts.filter((district) => normalizeSearch(district.name) === key);
  if (matches.length !== 1) return false;
  return matches[0].id;
}
