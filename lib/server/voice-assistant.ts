import 'server-only';
import { z } from 'zod';
import type { EquipmentInput, OrganizationDirectory, User } from '@/lib/types';
import {
  buildGeminiLiveSetup,
  buildGeminiLiveTokenConstraints,
  DEFAULT_GEMINI_LIVE_ENDPOINT,
  DEFAULT_GEMINI_LIVE_MODEL,
  DEFAULT_GEMINI_TOKEN_ENDPOINT,
  GEMINI_LIVE_FUNCTIONS,
  type GeminiLiveFunctionName,
} from '@/lib/voice-assistant';
import { normalizeAccessoryList } from '@/lib/accessories';
import { normalizeOrganizationName, OTHER_DISTRICT } from '@/lib/organization-directory';
import { normalizePhone } from '@/lib/utils';
import { equipmentSchema, phoneSchema } from '@/lib/validation';
import { assert } from './errors';
import type { Repository } from './repository';
import { runtimeEnv } from './env';

const directoryDistrictId = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .nullable()
  .optional()
  .default(null);
const imageIds = z
  .array(z.string().uuid())
  .max(10)
  .refine((ids) => new Set(ids).size === ids.length);
const voiceDraftSchema = z
  .object({
    name: z.string().max(160).default(''),
    serialNumber: z.string().max(120).default(''),
    ownerName: z.string().max(120).default(''),
    phone: z.string().max(30).default(''),
    organizationName: z.string().max(160).default(''),
    organizationDistrictId: directoryDistrictId,
    issue: z.string().max(2000).default(''),
    photoId: z.string().uuid().nullable().default(null),
    photoIds: imageIds.optional().default([]),
    accessories: z.array(z.string().max(80)).max(20).default([]),
  })
  .strict();
/** Topshirish oynasining ovozli holati; qabul draftidan alohida tekshiriladi. */
const handoverDraftSchema = z
  .object({
    equipmentId: z.string().uuid(),
    repaired: z.boolean().default(false),
    unrepaired: z.boolean().default(false),
    returned: z.boolean().default(false),
    returnedAnswered: z.boolean().default(false),
    repairNote: z.string().max(2000).default(''),
    receiptIds: imageIds.optional().default([]),
    requireHandoverPhoto: z.boolean().default(false),
  })
  .strict();
type HandoverDraft = z.infer<typeof handoverDraftSchema>;
const toolRequestSchema = z
  .object({
    callId: z.string().min(1).max(160),
    name: z.enum(GEMINI_LIVE_FUNCTIONS.map((item) => item.name) as [string, ...string[]]),
    args: z.record(z.string(), z.unknown()).default({}),
    flow: z.enum(['intake', 'handover']).optional().default('intake'),
    draft: z.unknown(),
  })
  .strict();

export type VoiceToolResult = {
  ok: boolean;
  error?: string;
  result?: Record<string, unknown>;
  event?: Record<string, unknown>;
};

async function requireVoiceAssistantEnabled(repo: Repository, workspaceId: string) {
  const workspace = await repo.getWorkspace(workspaceId);
  assert(
    workspace.voiceAssistantEnabled,
    403,
    'Ovozli AI yordamchi o‘chirilgan. Administrator uni sozlamalardan yoqishi mumkin.',
    'VOICE_ASSISTANT_DISABLED',
  );
}

function safeModelName(value: unknown) {
  const model = typeof value === 'string' ? value.trim().replace(/^models\//, '') : '';
  assert(
    model.length > 0 && model.length <= 100 && /^[a-zA-Z0-9._-]+$/.test(model),
    503,
    'Gemini Live model nomi noto‘g‘ri sozlangan.',
    'GEMINI_MODEL_INVALID',
  );
  return model;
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

/** Create a scoped Live session. The long-lived Gemini key never leaves the server. */
export async function createGeminiLiveSession(
  repo: Repository,
  workspaceId: string,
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

  const model = safeModelName(env.GEMINI_LIVE_MODEL ?? DEFAULT_GEMINI_LIVE_MODEL);
  const endpoint = safeLiveEndpoint(env.GEMINI_LIVE_ENDPOINT ?? DEFAULT_GEMINI_LIVE_ENDPOINT);
  // Production and Cloudflare Worker runtimes must always use the same-origin
  // relay: the long-lived key stays out of browser config and the Worker can
  // enforce the authenticated session before opening Google Live. Token
  // transport is retained only for local development.
  const cloudflareWorker = env.ASSETS !== undefined || env.WORKER_SELF_REFERENCE !== undefined;
  const transport =
    process.env.NODE_ENV === 'production' ||
    cloudflareWorker ||
    env.GEMINI_LIVE_TRANSPORT === 'proxy'
      ? 'proxy'
      : 'token';
  const directory = await repo.organizationDirectory(workspaceId);
  const setup = buildGeminiLiveSetup(model, directory);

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

const fieldAliases: Record<
  string,
  'name' | 'serialNumber' | 'ownerName' | 'phone' | 'organizationName' | 'issue' | 'accessories'
> = {
  name: 'name',
  apparat_nomi: 'name',
  qurilma_nomi: 'name',
  serialNumber: 'serialNumber',
  serial_number: 'serialNumber',
  seriya_raqami: 'serialNumber',
  ownerName: 'ownerName',
  owner_name: 'ownerName',
  egasining_ismi: 'ownerName',
  phone: 'phone',
  telefon: 'phone',
  telefon_raqami: 'phone',
  organizationName: 'organizationName',
  organization_name: 'organizationName',
  tashkilot: 'organizationName',
  muassasa: 'organizationName',
  issue: 'issue',
  description: 'issue',
  tavsif: 'issue',
  tavsifi: 'issue',
  accessories: 'accessories',
  aksessuarlar: 'accessories',
};
const fieldLimits = {
  name: 160,
  serialNumber: 120,
  ownerName: 120,
  phone: 30,
  organizationName: 160,
  issue: 2000,
  accessories: 20 * 80,
} as const;

function cleanFieldValue(value: string, maxLength: number) {
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();
  return clean.slice(0, maxLength);
}

function knownOrganizationDistricts(name: string, directory: OrganizationDirectory) {
  const key = normalizeOrganizationName(name);
  if (!key) return { matched: false, districtIds: [] as string[], unassigned: false };
  const matches = [...directory.saved, ...directory.institutions].filter(
    (organization) => normalizeOrganizationName(organization.name) === key,
  );
  return {
    matched: matches.length > 0,
    districtIds: [
      ...new Set(
        matches
          .map((organization) => organization.districtId)
          .filter((districtId): districtId is string => Boolean(districtId)),
      ),
    ],
    unassigned: matches.some((organization) => !organization.districtId),
  };
}

function missingFields(draft: z.infer<typeof voiceDraftSchema>, directory: OrganizationDirectory) {
  const missing: { field: string; label: string; reason?: string }[] = [];
  if (draft.name.trim().length < 2)
    missing.push({ field: 'name', label: 'apparat nomi', reason: 'Kamida 2 belgi kiriting.' });
  if (!phoneSchema.safeParse(draft.phone).success)
    missing.push({ field: 'phone', label: 'telefon raqami', reason: 'Yaroqli raqam kerak.' });

  const districtId = draft.organizationDistrictId;
  if (districtId && !directory.districts.some((district) => district.id === districtId)) {
    missing.push({ field: 'tuman', label: 'tuman yoki shahar', reason: 'Ro‘yxatdan tanlang.' });
  } else if (districtId && !draft.organizationName.trim()) {
    missing.push({
      field: 'organizationName',
      label: 'tashkilot yoki muassasa',
      reason: 'Tuman tanlangan.',
    });
  } else if (districtId) {
    const known = knownOrganizationDistricts(draft.organizationName, directory);
    if (known.matched && !known.unassigned && !known.districtIds.includes(districtId))
      missing.push({
        field: 'organizationName',
        label: 'tashkilot yoki muassasa',
        reason:
          'Bu nom boshqa tumandagi muassasaga tegishli. Tanlangan tumandagi tashkilotni tanlang.',
      });
  }
  return missing;
}

/** Aytilgan raqamni 6 xonali order formatiga keltiradi: 76 -> 000076. */
export function normalizeVoiceOrderNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits || digits.length > 6) return null;
  return digits.padStart(6, '0');
}

// Ovozli javobdagi apostrof turlari bir xil ko'rinishga keltiriladi.
function spokenKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[‘’`ʻ]/g, "'");
}

function handoverMissingFields(draft: HandoverDraft) {
  const missing: { field: string; label: string; reason?: string; optional?: boolean }[] = [];
  if (!draft.repaired && !draft.unrepaired)
    missing.push({
      field: 'holati',
      label: 'qurilmaning holati',
      reason: 'Tuzatildi yoki tuzatilmadi.',
    });
  if (!draft.repairNote.trim())
    missing.push({ field: 'tamir_izohi', label: 'ta’mir izohi', optional: true });
  if (!draft.returnedAnswered)
    missing.push({ field: 'egasiga_topshirildimi', label: 'egasiga topshirildimi' });
  if (draft.returned && !draft.receiptIds.length)
    missing.push({
      field: 'topshirish_rasmi',
      label: 'topshirish rasmi',
      reason: draft.requireHandoverPhoto
        ? 'Qurilmani egasi bilan birga bo‘lgan rasm majburiy.'
        : 'Rasm ixtiyoriy.',
      optional: !draft.requireHandoverPhoto,
    });
  return missing;
}

function toolFailure(error: string, extra: Record<string, unknown> = {}): VoiceToolResult {
  return { ok: false, error, result: { ok: false, error, ...extra } };
}

function draftAsEquipmentInput(draft: z.infer<typeof voiceDraftSchema>): EquipmentInput {
  return {
    name: draft.name,
    serialNumber: draft.serialNumber,
    ownerName: draft.ownerName,
    phone: draft.phone,
    organizationName: draft.organizationName,
    organizationDistrictId: draft.organizationDistrictId,
    issue: draft.issue,
    photoId: draft.photoId,
    photoIds: draft.photoIds,
    accessories: normalizeAccessoryList(draft.accessories),
  };
}

/** Buyurtma raqamini ochadi; draft hali kerak emas (oyna endi ochiladi). */
async function openOrderTool(
  repo: Repository,
  workspaceId: string,
  args: Record<string, unknown>,
): Promise<VoiceToolResult> {
  const parsed = z.object({ order_number: z.string().min(1).max(40) }).safeParse(args);
  if (!parsed.success) return toolFailure('Buyurtma raqamini matn ko‘rinishida yuboring.');
  const orderNumber = normalizeVoiceOrderNumber(parsed.data.order_number);
  if (!orderNumber)
    return toolFailure('Raqam 6 xonadan oshmasligi kerak. Foydalanuvchidan qayta so‘rang.', {
      orderNumber: parsed.data.order_number,
    });
  const item = await repo.findByCode(workspaceId, orderNumber);
  if (!item)
    return toolFailure(`#${orderNumber} buyurtma topilmadi. Raqamni qayta so‘rang.`, {
      orderNumber,
    });
  const condition =
    item.status === 'unrepaired' || item.unrepairedAt
      ? 'tuzatilmadi'
      : item.status === 'repairing'
        ? null
        : 'tuzatildi';
  return {
    ok: true,
    event: { type: 'order_opened', id: item.id, orderNumber: item.orderNumber, name: item.name },
    result: {
      id: item.id,
      orderNumber: item.orderNumber,
      name: item.name,
      status: item.status,
      ownerName: item.ownerName,
      holati: condition,
      repairNote: item.repairNote,
      returned: item.status === 'returned',
      hasHandoverPhoto: (item.receipts?.length ?? 0) > 0 || Boolean(item.receiptId),
    },
  };
}

/** Topshirish oqimi toolari: holat, izoh, topshirilganlik va tekshiruv. */
function runHandoverTool(
  name: string,
  args: Record<string, unknown>,
  draft: HandoverDraft,
): VoiceToolResult {
  if (name === 'fill_handover_field') {
    const parsed = z
      .object({
        field_name: z.enum(['holati', 'tamir_izohi', 'egasiga_topshirildimi']),
        value: z.string().max(2000),
      })
      .safeParse(args);
    if (!parsed.success)
      return toolFailure(
        'Maydon nomi va qiymatini yuboring: holati, tamir_izohi yoki egasiga_topshirildimi.',
      );
    const { field_name: field, value } = parsed.data;

    if (field === 'holati') {
      const key = spokenKey(value);
      const fixed = ['tuzatildi', 'tayyor', 'tuzatilgan', 'ishlayapti', 'soz', 'ready'].includes(
        key,
      );
      const unfixed = [
        'tuzatilmadi',
        'tuzatilmagan',
        'nosoz',
        'ishlamayapti',
        'buzulgan',
        'unrepaired',
      ].includes(key);
      if (!fixed && !unfixed)
        return toolFailure('Holat “tuzatildi” yoki “tuzatilmadi” bo‘lishi kerak.', { field });
      const outcome = fixed ? 'tuzatildi' : 'tuzatilmadi';
      return {
        ok: true,
        event: { type: 'field_filled', field: 'holati', value: outcome },
        result: { field: 'holati', value: outcome },
      };
    }

    if (field === 'egasiga_topshirildimi') {
      const key = spokenKey(value);
      const yes = ['ha', 'yes', 'topshirildi', 'topshirilyapti', 'berildi', 'true'].includes(key);
      const no = ["yo'q", 'yoq', 'no', 'hali', 'topshirilmadi', 'false'].includes(key);
      if (!yes && !no) return toolFailure('Javob “ha” yoki “yo‘q” bo‘lishi kerak.', { field });
      return {
        ok: true,
        event: { type: 'field_filled', field: 'returned', value: yes },
        result: { field: 'returned', value: yes },
      };
    }

    const note = cleanFieldValue(value, 2000);
    return {
      ok: true,
      event: { type: 'field_filled', field: 'repairNote', value: note },
      result: { field: 'repairNote', value: note },
    };
  }

  if (name === 'report_missing_fields') {
    const missing = handoverMissingFields(draft);
    // Ixtiyoriy maydonlar "tayyor" holatiga to'sqinlik qilmaydi.
    return {
      ok: true,
      result: { ready: missing.every((item) => item.optional), missingFields: missing },
    };
  }

  if (name === 'confirm_and_submit') {
    if (draft.repaired && draft.unrepaired)
      return toolFailure('Holat ikki xil belgilangan. Faqat bittasini qoldiring.');
    // Ixtiyoriy maydonlar (izoh, ixtiyoriy rasm) saqlashga to'sqinlik qilmaydi.
    const missing = handoverMissingFields(draft).filter((item) => !item.optional);
    if (missing.length)
      return toolFailure('Topshirish hali tayyor emas. Yetishmayotgan maydonlarni to‘ldiring.', {
        missingFields: missing,
      });
    return {
      ok: true,
      result: {
        ready: true,
        requiresConfirmation: true,
        saved: false,
        xabar:
          'Ma’lumotlar tekshirildi, lekin hali saqlanmadi. Foydalanuvchi “Qabul qilish” tugmasini bosgachgina buyurtma holati yangilanadi.',
      },
    };
  }

  return toolFailure('Bu amal topshirish oqimida qo‘llab-quvvatlanmaydi.');
}

/** Execute one model-requested tool against the authenticated user's workspace. */
export async function executeGeminiVoiceTool(
  repo: Repository,
  user: User,
  rawRequest: unknown,
): Promise<VoiceToolResult> {
  await requireVoiceAssistantEnabled(repo, user.workspaceId);
  const request = toolRequestSchema.parse(rawRequest);
  const { name, args, flow } = request;

  // Bu ikki amal brauzerda bajariladi (modal ochish, audio o'qish);
  // serverga yetib kelsa, modelga tushunarli xato qaytadi.
  if (name === 'choose_flow' || name === 'ask_field')
    return toolFailure('Bu amal brauzer tomonida bajariladi.');

  if (name === 'open_order') return openOrderTool(repo, user.workspaceId, args);

  if (flow === 'handover') {
    const draft = handoverDraftSchema.parse(request.draft);
    return runHandoverTool(name, args, draft);
  }

  const draft = voiceDraftSchema.parse(request.draft);
  const directory = await repo.organizationDirectory(user.workspaceId);

  if (name === 'fill_handover_field')
    return toolFailure(
      'Bu amal topshirish oqimiga tegishli. Avval choose_flow bilan oqimni tanlang.',
    );

  if (name === 'get_tumanlar') {
    return {
      ok: true,
      result: {
        tumanlar: [...directory.districts, { id: OTHER_DISTRICT, name: 'Boshqa hudud / tumansiz' }],
      },
    };
  }

  if (name === 'get_tashkilotlar') {
    const parsed = z.object({ tuman_id: z.string().min(1).max(64) }).safeParse(args);
    if (!parsed.success) return toolFailure('get_tumanlar ro‘yxatidan tuman IDsi yuboring.');
    const districtId = parsed.data.tuman_id;
    if (!directory.districts.some((district) => district.id === districtId))
      return toolFailure('Bu tuman ro‘yxatda yo‘q. get_tumanlar natijasidan tanlang.');
    if (draft.organizationDistrictId !== districtId)
      return toolFailure('Avval select_option orqali shu tumanni tanlang, keyin ro‘yxatni oling.');

    const seen = new Set<string>();
    const options = [
      ...directory.saved
        .filter((organization) => organization.districtId === districtId)
        .map((organization) => ({ ...organization, source: 'saved' as const })),
      ...directory.institutions
        .filter((institution) => institution.districtId === districtId)
        .map((institution) => ({ ...institution, source: 'directory' as const })),
    ].filter((organization) => {
      const key = normalizeOrganizationName(organization.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return { ok: true, result: { tuman_id: districtId, tashkilotlar: options } };
  }

  if (name === 'fill_field') {
    const parsed = z
      .object({ field_name: z.string().min(1).max(64), value: z.string().max(2400) })
      .safeParse(args);
    if (!parsed.success)
      return toolFailure('Maydon nomi va uning qiymatini matn ko‘rinishida yuboring.');
    const field = fieldAliases[parsed.data.field_name];
    if (!field)
      return toolFailure('Bu oddiy matn maydoni tanilmaydi. Tumanni select_option bilan tanlang.');
    const rawValue = parsed.data.value;
    if (field === 'accessories') {
      const accessories = normalizeAccessoryList(
        rawValue
          .split(/[,;\n]+/)
          .map((item) => cleanFieldValue(item, 80))
          .filter(Boolean),
      );
      return {
        ok: true,
        event: { type: 'field_filled', field, value: accessories },
        result: { field, value: accessories },
      };
    }

    let value = cleanFieldValue(rawValue, fieldLimits[field]);
    if (field === 'phone' && value) {
      const direct = phoneSchema.safeParse(value);
      const normalized = direct.success ? direct : phoneSchema.safeParse(normalizePhone(value));
      if (!normalized.success)
        return toolFailure(
          'Telefon raqami aniq emas. Foydalanuvchidan raqamni qayta aytishini so‘rang.',
          {
            field,
          },
        );
      value = normalized.data;
    }
    return {
      ok: true,
      event: { type: 'field_filled', field, value },
      result: { field, value },
    };
  }

  if (name === 'select_option') {
    const parsed = z
      .object({ field_name: z.enum(['tuman', 'tashkilot']), option_id: z.string().min(1).max(80) })
      .safeParse(args);
    if (!parsed.success) return toolFailure('Select maydoni va ro‘yxatdagi option_id ni yuboring.');
    const { field_name: field, option_id: optionId } = parsed.data;

    if (field === 'tuman') {
      if (optionId === OTHER_DISTRICT) {
        return {
          ok: true,
          event: {
            type: 'field_filled',
            field: 'tuman',
            value: 'Boshqa hudud / tumansiz',
            optionId,
            districtId: null,
            resetOrganization: draft.organizationDistrictId !== null,
          },
          result: { field, value: 'Boshqa hudud / tumansiz' },
        };
      }
      const district = directory.districts.find((item) => item.id === optionId);
      if (!district) return toolFailure('Tuman IDsi joriy ish maydoni ro‘yxatida yo‘q.');
      return {
        ok: true,
        event: {
          type: 'field_filled',
          field: 'tuman',
          value: district.name,
          optionId: district.id,
          districtId: district.id,
          resetOrganization: draft.organizationDistrictId !== district.id,
        },
        result: { field, value: district.name },
      };
    }

    const districtId = draft.organizationDistrictId;
    if (!districtId || !directory.districts.some((district) => district.id === districtId))
      return toolFailure('Avval haqiqiy tumanni tanlang.');
    const organization = [
      ...directory.saved.filter((item) => item.districtId === districtId),
      ...directory.institutions.filter((item) => item.districtId === districtId),
    ].find((item) => item.id === optionId);
    if (!organization) return toolFailure('Tashkilot tanlangan tumandagi ro‘yxatda topilmadi.');
    return {
      ok: true,
      event: {
        type: 'field_filled',
        field: 'organizationName',
        value: organization.name,
        optionId: organization.id,
        districtId,
      },
      result: { field: 'organizationName', value: organization.name },
    };
  }

  if (name === 'report_missing_fields') {
    const missing = missingFields(draft, directory);
    return {
      ok: true,
      result: {
        ready: missing.length === 0,
        missingFields: missing,
      },
    };
  }

  if (name === 'confirm_and_submit') {
    const missing = missingFields(draft, directory);
    if (missing.length)
      return toolFailure(
        'Saqlashga hali tayyor emas. Yetishmayotgan majburiy maydonlarni to‘ldiring.',
        {
          missingFields: missing,
        },
      );
    const parsed = equipmentSchema.safeParse(draftAsEquipmentInput(draft));
    if (!parsed.success)
      return toolFailure('Forma tekshiruvdan o‘tmadi. Telefon va qurilma nomini qayta tekshiring.');

    if (
      parsed.data.organizationDistrictId &&
      !directory.districts.some((district) => district.id === parsed.data.organizationDistrictId)
    )
      return toolFailure('Tuman ro‘yxatda topilmadi. Yaroqli tumanni qaytadan tanlang.');
    if (parsed.data.organizationDistrictId && !parsed.data.organizationName.trim())
      return toolFailure('Tanlangan tuman uchun muassasa nomi kerak.', {
        missingFields: [{ field: 'organizationName', label: 'tashkilot yoki muassasa' }],
      });

    // The model may only validate and stage the intake. Writing to the
    // repository happens in the normal form submit path after the technician
    // explicitly taps "Qabul qilish" in the assistant's review card.
    return {
      ok: true,
      result: {
        ready: true,
        requiresConfirmation: true,
        saved: false,
        qurilma: parsed.data.name,
        xabar:
          'Ma’lumotlar tekshirildi, lekin hali saqlanmadi. Foydalanuvchi “Qabul qilish” tugmasini bosgachgina qurilma yaratiladi.',
      },
    };
  }

  return toolFailure('So‘ralgan AI amali qo‘llab-quvvatlanmaydi.');
}

export function isGeminiLiveFunctionName(value: string): value is GeminiLiveFunctionName {
  return GEMINI_LIVE_FUNCTIONS.some((tool) => tool.name === value);
}
