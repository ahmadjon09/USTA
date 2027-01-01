import 'server-only';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Repository } from '../repository';
import type { Equipment, EquipmentInput, EquipmentUpdate, Upload, User } from '@/lib/types';
import { EQUIPMENT_STATUSES } from '@/lib/types';
import { readUploadImage, storeImage } from '../image-store';
import { aiDescriptionSchema, aiDraftSchema, aiModelSchema, normalizeAiDraft } from '../ai-fields';
import { AI_MODEL_MAX, AI_DESCRIPTION_MAX } from '@/lib/ai-fields';
import { CrmService, roleLabel, type RepairDetails } from '../service';
import { AppError } from '../errors';
import { buildAppContext } from './context';
import { downloadChatFile, type ChatFileParam } from './file-download';
import {
  equipmentSchema,
  equipmentUpdateSchema,
  passwordChangeSchema,
  profileSchema,
  settingsSchema,
  workerPasswordSchema,
  workerSchema,
} from '@/lib/validation';
import { hashPassword, verifyPassword, DUMMY_PASSWORD_HASH } from '../password';
import { NO_DISTRICT, STATISTICS_PERIODS } from '@/lib/admin-metrics';
import { exportDateRange, isIsoDate } from '@/lib/date-range';
import {
  TOPICS_ALL_ORGANIZATIONS,
  TOPICS_NO_ORGANIZATION,
  TOPICS_UNASSIGNED,
  type TopicScope,
} from '@/lib/topics';

/**
 * Full-access, role-aware MCP tools for ChatGPT connectors.
 *
 * Every tool goes through `CrmService` — the same layer the web router uses —
 * so permissions match the web matrix exactly and every write is attributed
 * to the OAuth account (`created_by`/`updated_by`/audit) with `source=mcp`.
 * The actor is always the freshly loaded token owner; no tool accepts a user
 * id or role argument. Destructive tools preview first and need `confirm`.
 */
export interface McpContext {
  repo: Repository;
  workspaceId: string;
  /** Absolute origin of this deployment, used to build image URLs. */
  origin: string;
  /** The account that authorized this OAuth connection. */
  actor: User;
  /** OAuth scopes granted to this connection. */
  scope: string;
  clientId?: string;
  clientName?: string;
}

/** Base64 images are heavy; keep the smallest useful ones inline. */
const MAX_INLINE_IMAGE_BYTES = 1_200_000;
const DEVICE_LIST_LIMIT_DEFAULT = 15;
const DEVICE_LIST_LIMIT_MAX = 50;
const DEVICE_SEARCH_MAX = 100;

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

const failure = (code: string, message: string, extra?: Record<string, unknown>) => ({
  isError: true,
  content: [
    {
      type: 'text' as const,
      text: JSON.stringify({ error: { code, message, ...(extra ?? {}) } }, null, 2),
    },
  ],
});

/** Map service/repository failures onto readable MCP errors. */
function failFromError(error: unknown) {
  if (error instanceof z.ZodError)
    return failure(
      'INVALID_INPUT',
      error.issues.map((issue) => issue.message).join('; ') || 'Ma’lumotlarni tekshiring',
    );
  if (error instanceof AppError) return failure(error.code, error.message);
  console.error('[MCP] Tool xatosi:', (error as Error)?.name, (error as Error)?.message);
  return failure('INTERNAL_ERROR', 'Serverda xatolik. Qayta urinib ko‘ring.');
}

const guard = async <T>(run: () => Promise<T>): Promise<T | ReturnType<typeof failure>> => {
  try {
    return await run();
  } catch (error) {
    return failFromError(error);
  }
};

const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const DESTRUCTIVE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** ChatGPT file parameter shape (OpenAI Apps SDK `openai/fileParams`). */
const chatFileSchema = z
  .object({
    download_url: z.string().url().max(2048),
    file_id: z.string().min(1).max(200),
    mime_type: z.string().max(120).optional(),
    file_name: z.string().max(255).optional(),
  })
  .strict();
const chatFilesMeta = { 'openai/fileParams': ['images'] } as const;

/** Absolute, token-scoped photo URL: the connector can fetch it without auth. */
function publicPhotoUrl(origin: string, device: Equipment) {
  if (!device.photoUrl || !device.publicToken) return null;
  return `${origin}/api/public/${device.publicToken}/photo`;
}

function imageUrl(origin: string, image: { url: string }) {
  return image.url.startsWith('http') ? image.url : `${origin}${image.url}`;
}

function deviceSummary(origin: string, device: Equipment) {
  const acceptedBy = device.createdByName
    ? {
        id: device.createdById,
        full_name: device.createdByName,
        phone: device.createdByPhone || null,
        avatar_url:
          device.createdByAvatarUrl && device.publicToken
            ? `${origin}/api/public/${device.publicToken}/avatar`
            : null,
      }
    : null;
  return {
    id: device.id,
    order_number: device.orderNumber,
    short_id: device.shortId,
    // The workshop's real record. `model` mirrors `name` (the app has no
    // separate model column); the AI suggestion lives in `model_ai` only.
    name: device.name,
    model: device.name,
    kind: device.kind,
    repair_status: device.status,
    status: device.status,
    serial_number: device.serialNumber,
    owner_name: device.ownerName,
    phone: device.phone,
    organization: device.organizationId
      ? {
          id: device.organizationId,
          name: device.organizationName || null,
          district_id: device.organizationDistrictId ?? null,
        }
      : null,
    organization_name: device.organizationName || null,
    organization_district_id: device.organizationDistrictId ?? null,
    // Markdown (rendered safely in the web UI).
    issue: device.issue,
    repair_note: device.repairNote ?? '',
    accessories: device.accessories ?? [],
    breakdown_at: device.breakdownAt,
    accepted_by: acceptedBy,
    accepted_by_name: device.createdByName || null,
    accepted_at: device.createdAt,
    updated_at: device.updatedAt,
    updated_by: device.updatedByName
      ? { id: device.updatedById ?? null, full_name: device.updatedByName, phone: device.updatedByPhone ?? null }
      : null,
    repaired_at: device.repairedAt ?? null,
    unrepaired_at: device.unrepairedAt ?? null,
    returned_at: device.returnedAt ?? null,
    archived_at: device.archivedAt ?? null,
    version: device.version,
    photos_count: device.photos?.length ?? 0,
    receipts_count: device.receipts?.length ?? 0,
    model_ai: device.modelAi ?? null,
    description_ai: device.descriptionAi ?? null,
    ai_status: device.aiStatus ?? 'none',
    ai_updated_at: device.aiUpdatedAt ?? null,
    ai_source: device.aiSource ?? null,
    ai_account:
      device.aiClientId || device.aiClientName || device.aiSource
        ? {
            client_id: device.aiClientId ?? null,
            client_name: device.aiClientName ?? null,
            source: device.aiSource ?? null,
          }
        : null,
    ai_actor: device.aiActorName
      ? { id: device.aiActorId ?? null, full_name: device.aiActorName, phone: device.aiActorPhone ?? null }
      : null,
    ai_reviewer: device.aiReviewerName
      ? { id: device.aiReviewerId ?? null, full_name: device.aiReviewerName, phone: device.aiReviewerPhone ?? null }
      : null,
    image_url: publicPhotoUrl(origin, device),
  };
}

function repairEntryView(entry: NonNullable<Equipment['repairEntries']>[number]) {
  return {
    id: entry.id,
    fixed: entry.fixed,
    notes: entry.notes,
    parts: entry.parts,
    outcome: entry.outcome,
    source: entry.source,
    created_at: entry.createdAt,
    actor: { id: entry.actorId, full_name: entry.actorName, phone: entry.actorPhone },
    client_name: entry.clientName,
  };
}

export function createMcpServer(context: McpContext) {
  const { repo, workspaceId, origin, actor, scope, clientId, clientName } = context;
  const svc = new CrmService(repo, {
    user: actor,
    source: 'mcp',
    clientId: clientId ?? null,
    clientName: clientName ?? null,
  });
  const scopes = scope.split(/[\s,]+/).filter(Boolean);
  const hasWrite = scopes.includes('mcp:write');

  const server = new McpServer(
    { name: 'ustaxona-mcp', version: '2.0.0' },
    {
      capabilities: { tools: {}, resources: {} },
      instructions: [
        'Ustaxona — ta’mir ustaxonasi registri. Siz ulangan akkaunt nomidan harakat qilasiz (rolingiz get_my_profile da).',
        'Qoidalar: (1) Yangi qurilma qabul qilishda BARCHA maydonlarni so‘rang (nom, telefon, nosozlik tavsifi, seriya, egasi, tashkilot/tuman, aksessuarlar). Ma’lumotni o‘ylab topmang; foydalanuvchi “noma’lum” desa, schema ruxsat bergan maydonni bo‘sh yuboring (issue uchun ""), lekin maydonning o‘zini qoldirmang.',
        '(2) Qurilmani “tayyor” deb belgilashdan OLDIN so‘rang: nima tuzatildi, qaysi qismlar ishlatildi (nom, soni, narxi — tizimda narx bo‘lsa), izoh. Qism ishlatilmagan bo‘lsa repair_no_parts=true yuboring. Server buni majburan tekshiradi (REPAIR_DETAILS_REQUIRED).',
        '(3) Avval ta’mirlangan qurilma qayta kelsa, record_repair_entry bilan YANGI yozuv qo‘shing — eski tarix o‘chmaydi.',
        '(4) Bir nechta qurilma mos kelsa, ro‘yxatni ko‘rsatib foydalanuvchidan qaysi birini tanlashini so‘rang; o‘zingiz taxmin qilmang.',
        '(5) O‘chirishdan oldin tool preview qaytaradi — foydalanuvchi tasdiqlagach confirm=true bilan yuboring.',
        '(6) Tavsif va izohlar Markdown yozilishi mumkin. AI qoralama (model_ai/description_ai) faqat taklif: asosiy yozuvga administrator tasdiqlagach ko‘chadi.',
        'Domen, holatlar va huquqlaringiz: get_app_context. Holatlar: repairing (ta’mirda), ready (tayyor), unrepaired (tuzatilmadi), returned (egaga qaytarildi).',
      ].join(' '),
    },
  );

  const requireWrite = () =>
    hasWrite
      ? null
      : failure('FORBIDDEN', 'Bu amal uchun mcp:write scope kerak. ChatGPTda ulanishni qayta qiling.');

  /** Download ChatGPT files and store them exactly like web uploads. */
  const storeChatImages = async (files: ChatFileParam[], kind: Upload['kind']) => {
    const ids: string[] = [];
    for (const file of files) {
      const { bytes, mime } = await downloadChatFile(file);
      const id = crypto.randomUUID();
      const stored = await storeImage({ id, workspaceId, bytes, mime, kind });
      await repo.saveUpload({
        id,
        workspaceId,
        ownerId: actor.id,
        kind,
        mime,
        size: bytes.length,
        url: stored.url,
        path: stored.path ?? null,
        data: stored.data,
        storage: stored.storage,
      });
      ids.push(id);
    }
    return ids;
  };

  const pagingSchema = {
    limit: z
      .number()
      .int()
      .min(1)
      .max(DEVICE_LIST_LIMIT_MAX)
      .default(DEVICE_LIST_LIMIT_DEFAULT)
      .describe(`Sahifa o‘lchami (1-${DEVICE_LIST_LIMIT_MAX}, default ${DEVICE_LIST_LIMIT_DEFAULT}).`),
    offset: z.number().int().min(0).max(1_000_000).default(0).describe('Nechta yozuvni o‘tkazib yuborish.'),
  };
  const querySchema = z
    .string()
    .trim()
    .min(1)
    .max(DEVICE_SEARCH_MAX)
    .describe('Erkin matn: qurilma nomi/modeli, seriya, mijoz ismi/telefoni, buyruq raqami yoki tashkilot.');
  const statusSchema = z
    .enum(EQUIPMENT_STATUSES)
    .describe('Holat filtri: repairing|ready|unrepaired|returned.');
  const uuidSchema = z.string().uuid().describe('UUID.');

  const pageDevices = async (input: {
    limit: number;
    offset: number;
    query?: string;
    status?: Equipment['status'];
    organization_id?: string;
    created?: 'today' | 'yesterday' | 'thisMonth';
    archived?: boolean;
    only_missing_ai?: boolean;
    contract_issued?: boolean;
    sort?: 'newest' | 'oldest';
  }) => {
    const { limit, offset, query, status, organization_id, created, archived, only_missing_ai, contract_issued, sort } = input;
    const raw = query?.trim() ?? '';
    // Phones are stored in `search_text` as digits only (`998901234567`), so a
    // human-typed `90 123 45 67` would never match. Phone-shaped queries are
    // compacted to digits first (same trick as the previous version).
    const digits = raw.replace(/[^0-9]/g, '');
    const phoneLike = digits.length >= 5 && /^[0-9\s()+-]+$/.test(raw);
    const search = raw ? (phoneLike ? digits : raw) : undefined;
    const page = Math.floor(offset / limit) + 1;
    const result = await svc.listDevices({
      page,
      limit,
      sort: sort ?? 'newest',
      search,
      status,
      organizationId: organization_id,
      created,
      archived: archived ?? false,
      onlyMissingAi: only_missing_ai ?? false,
      contractIssued: contract_issued,
    });
    const skip = offset - (page - 1) * limit;
    const items = result.items.slice(skip, skip + limit).map((device) => deviceSummary(origin, device));
    return text({
      total: result.total,
      offset,
      limit,
      query: search ?? null,
      status: status ?? null,
      archived: archived ?? false,
      only_missing_ai: only_missing_ai ?? false,
      contract_issued: contract_issued ?? null,
      count: items.length,
      has_more: offset + items.length < result.total,
      devices: items,
    });
  };

  const nextMissing = async () => {
    const [all, missing] = await Promise.all([
      svc.listDevices({ page: 1, limit: 1 }),
      svc.listDevices({ page: 1, limit: 1, sort: 'oldest', onlyMissingAi: true }),
    ]);
    const device = missing.items[0];
    return {
      total: all.total,
      remaining: missing.total,
      with_ai: Math.max(all.total - missing.total, 0),
      done: missing.total === 0,
      device: device ? deviceSummary(origin, device) : null,
    };
  };

  const repairInputSchema = {
    repair_fixed: z
      .string()
      .trim()
      .min(2)
      .max(2000)
      .optional()
      .describe('Nima tuzatildi (Markdown). ready/unrepaired uchun majburiy (REPAIR_DETAILS_REQUIRED).'),
    repair_parts: z
      .array(
        z
          .object({
            name: z.string().trim().min(2).max(80),
            quantity: z.number().int().min(1).max(10_000),
            price: z.number().int().min(0).describe('Bir dona narxi (so‘m); tizimda narx bo‘lsa kiriting.').optional(),
          })
          .strict(),
      )
      .max(20)
      .optional()
      .describe('Ishlatilgan ehtiyot qismlar. Bo‘sh bo‘lsa repair_no_parts=true kerak.'),
    repair_no_parts: z
      .boolean()
      .optional()
      .describe('true = ta’mirda hech qanday qism ishlatilmadi.'),
    repair_notes: z.string().trim().max(2000).optional().describe('Ta’mir izohi (Markdown).'),
  };

  const toRepairDetails = (input: {
    repair_fixed?: string;
    repair_parts?: { name: string; quantity: number; price?: number }[];
    repair_no_parts?: boolean;
    repair_notes?: string;
  }): RepairDetails => ({
    fixed: input.repair_fixed ?? '',
    parts: (input.repair_parts ?? []).map((part) => ({
      name: part.name,
      quantity: part.quantity,
      price: part.price ?? null,
    })),
    noParts: input.repair_no_parts ?? false,
    notes: input.repair_notes ?? '',
  });

  // ---------------------------------------------------------- context/me
  server.registerTool(
    'get_app_context',
    {
      title: 'Ilova konteksti (domen, holatlar, huquqlar)',
      description:
        'Ustaxona domenini tushuntiradi: qurilma maydonlari (schema’dan), holatlar va o‘tishlar, ta’mir qoidalari va JORİY rolning huquqlari. Ishni boshlashdan oldin bir marta chaqiring.',
      inputSchema: {},
      annotations: READ,
    },
    async () => text(buildAppContext(actor).data),
  );

  server.registerTool(
    'get_my_profile',
    {
      title: 'Mening profilim',
      description: 'Ulanish orqali kirgan akkaunt: ism, telefon, rol (admin yoki usta) va ishxona. Barcha yozuvlar shu akkauntga yoziladi.',
      inputSchema: {},
      annotations: READ,
    },
    async () =>
      text({
        id: actor.id,
        full_name: actor.fullName,
        phone: actor.phone,
        role: actor.role === 'worker' ? 'usta' : actor.role,
        raw_role: actor.role,
        active: actor.active,
        workspace_id: actor.workspaceId,
        avatar_url: actor.avatarUrl,
        scopes: scopes,
        client_name: clientName ?? null,
      }),
  );

  // -------------------------------------------------------------- devices
  server.registerTool(
    'list_devices',
    {
      title: 'Qurilmalar ro‘yxati',
      description:
        'Qurilmalarni sahifalab ko‘radi (status, tashkilot, sana, arxiv va AI holati filtrlari bilan). Faol qurilmalar default; arxiv uchun archived=true.',
      inputSchema: {
        ...pagingSchema,
        query: querySchema.optional(),
        status: statusSchema.optional(),
        organization_id: uuidSchema.optional().describe('Tashkilot UUID filtri.'),
        created: z.enum(['today', 'yesterday', 'thisMonth']).optional().describe('Yaratilgan sana filtri.'),
        archived: z.boolean().optional().describe('true = faqat arxivdagilar; default false = faollar.'),
        only_missing_ai: z.boolean().default(false).describe('Faqat AI taklifi yo‘q qurilmalar.'),
        contract_issued: z.boolean().optional().describe('Shartnoma berilganligi bo‘yicha filtr.'),
        sort: z.enum(['newest', 'oldest']).optional(),
      },
      annotations: READ,
    },
    async (input) => guard(async () => pageDevices(input)),
  );

  server.registerTool(
    'search_devices',
    {
      title: 'Qurilma qidirish',
      description:
        'Har qanday esda qolgan belgi bilan qidirish: model/nom, seriya, mijoz ismi yoki telefoni, buyruq raqami, tashkilot. Bir nechta natija chiqsa — foydalanuvchidan tanlashini so‘rang.',
      inputSchema: {
        query: querySchema,
        limit: pagingSchema.limit,
        offset: pagingSchema.offset,
        status: statusSchema.optional(),
        archived: z.boolean().optional(),
        only_missing_ai: z.boolean().default(false),
        contract_issued: z.boolean().optional(),
      },
      annotations: READ,
    },
    async (input) => guard(async () => pageDevices(input)),
  );

  server.registerTool(
    'get_device',
    {
      title: 'Qurilma tafsiloti',
      description:
        'Bitta qurilmaning to‘liq yozuvi: ta’mir tarixi (repair_entries), rasmlar, shartnoma, AI taklifi va audit izlari. Rasm kichik bo‘lsa image bloki ham qaytadi.',
      inputSchema: { id: uuidSchema.describe('Qurilma id (UUID).') },
      annotations: READ,
    },
    async ({ id }) =>
      guard(async () => {
        const device = await svc.getDevice(id, true);
        const contract = await svc.getDeviceContract(id);
        const payload = {
          ...deviceSummary(origin, device),
          photos: (device.photos ?? []).map((photo) => ({
            id: photo.id,
            url: imageUrl(origin, photo),
          })),
          receipts: (device.receipts ?? []).map((receipt) => ({
            id: receipt.id,
            url: imageUrl(origin, receipt),
          })),
          repair_entries: (device.repairEntries ?? []).map(repairEntryView),
          ai_actions: device.aiActions ?? [],
          contract,
          logs: (device.logs ?? []).map((log) => ({
            id: log.id,
            action: log.action,
            from_status: log.fromStatus,
            to_status: log.toStatus,
            actor_name: log.actorName,
            source: log.source ?? 'web',
            created_at: log.createdAt,
            changes: log.changes,
          })),
        };
        const inline = await inlinePhoto(repo, device);
        return {
          content: [
            { type: 'text' as const, text: JSON.stringify(payload, null, 2) },
            ...(inline ? [{ type: 'image' as const, data: inline.data, mimeType: inline.mime }] : []),
          ],
        };
      }),
  );

  server.registerTool(
    'next_device_ai',
    {
      title: 'AI taklifi yo‘q keyingi qurilma',
      description:
        'Eng eski, hali AI taklifi yozilmagan qurilma + progress. Tartib: next_device_ai → get_device → update_device_ai → yana next_device_ai (device null bo‘lgunga qadar).',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text(await nextMissing())),
  );

  server.registerTool(
    'find_device_by_code',
    {
      title: 'Kod bo‘yicha topish (QR/buyruq)',
      description: 'QR kod, qisqa ID, public token, buyruq raqami yoki UUID bo‘yicha qurilmani topadi (arxivdagini ham). Webdagi QR skaner bilan bir xil.',
      inputSchema: { code: z.string().trim().min(1).max(120).describe('QR kod / buyruq raqami / qisqa ID.') },
      annotations: READ,
    },
    async ({ code }) =>
      guard(async () => {
        const device = await svc.findByCode(code);
        if (!device) return failure('NOT_FOUND', 'Bu kod bo‘yicha qurilma topilmadi.');
        return text({ ...deviceSummary(origin, device), archived: !!device.archivedAt });
      }),
  );

  server.registerTool(
    'get_summary',
    {
      title: 'Xulosa (dashboard)',
      description: 'Holatlar bo‘yicha sonlar: jami, ta’mirda, tayyor, tuzatilmadi, qaytarildi, shu oy va 7 kunlik dinamika.',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text(await svc.summary())),
  );

  server.registerTool(
    'get_statistics',
    {
      title: 'Admin statistikasi',
      description: 'Faqat administrator. Tuman/holat/tur bo‘yicha guruhlangan sonlar va eng ko‘p qurilmalar ro‘yxati.',
      inputSchema: {
        period: z.enum(STATISTICS_PERIODS).default('all').describe('all|month|year.'),
        district_id: z.string().max(64).optional().describe('Tuman id; "_unassigned" = tuman ko‘rsatilmaganlar.'),
        page: z.number().int().min(1).max(10_000).default(1),
      },
      annotations: READ,
    },
    async ({ period, district_id, page }) =>
      guard(async () => {
        const range = exportDateRange(period) ?? undefined;
        const districtId =
          district_id === NO_DISTRICT ? null : district_id === undefined ? undefined : district_id;
        return text({ ...(await svc.getStatistics({ range, districtId, page })), period, district: district_id ?? null });
      }),
  );

  server.registerTool(
    'list_recent_activity',
    {
      title: 'So‘nggi faollik',
      description: 'So‘nggi 24 soatdagi qurilma o‘zgarishlari (kim, qanday holatga o‘tkazdi, manba web/mcp).',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text({ activity: await svc.listRecentActivity() })),
  );

  server.registerTool(
    'phone_suggestions',
    {
      title: 'Telefon takliflari',
      description: 'Avval kiritilgan telefonlardan boshlanishi bo‘yicha takliflar (qabul formasidagi kabi).',
      inputSchema: { query: z.string().max(30).default('') },
      annotations: READ,
    },
    async ({ query }) => guard(async () => text({ phones: await svc.phoneSuggestions(query) })),
  );

  server.registerTool(
    'export_devices',
    {
      title: 'Qurilmalarni eksport qilish (sahifalab)',
      description:
        'Excel eksportining server qismi: holat va sana filtri bilan bir snapshot’dan sahifama-sahifa o‘qiydi. cursor keyingi sahifa uchun.',
      inputSchema: {
        cursor: z.string().regex(/^\d{1,18}$/).optional().describe('Oldingi sahifadan olingan cursor.'),
        status: z.enum(['all', ...EQUIPMENT_STATUSES]).default('all'),
        range: z.enum(['all', 'month', 'year', 'custom']).default('all'),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD (custom uchun).'),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      },
      annotations: READ,
    },
    async ({ cursor, status, range, from, to }) =>
      guard(async () => {
        if (range === 'custom') {
          if (!from || !isIsoDate(from)) return failure('INVALID_DATE', 'Eksport uchun boshlanish sanasini tanlang (YYYY-MM-DD).');
          if (to && (!isIsoDate(to) || to < from)) return failure('INVALID_DATE', 'Tugash sanasi boshlanishdan keyin bo‘lsin.');
        }
        const bounds = exportDateRange(range, from, to);
        const snapshot = new Date().toISOString();
        const page = await svc.exportDevices(cursor ?? null, snapshot, {
          ...(status === 'all' ? {} : { status }),
          ...(bounds ?? {}),
        });
        return text({
          snapshot: page.snapshot,
          next_cursor: page.nextCursor,
          items: page.items.map((device) => deviceSummary(origin, device)),
        });
      }),
  );

  // ------------------------------------------------- organizations & parts
  server.registerTool(
    'list_organizations',
    {
      title: 'Tashkilotlar',
      description: 'Faol qurilmalari bor tashkilotlar ro‘yxati (qurilma soni bilan), qidiruv bilan.',
      inputSchema: { query: z.string().max(160).optional() },
      annotations: READ,
    },
    async ({ query }) => guard(async () => text({ organizations: await svc.listOrganizations(query ?? '') })),
  );

  server.registerTool(
    'get_organization_directory',
    {
      title: 'Hududlar va muassasalar katalogi',
      description:
        'Tumanlar, ularning muassasalari va ishxona ilgari saqlagan tashkilot nomlari. Yangi qurilmada organization_district_id shu yerdan tanlanadi.',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text(await svc.organizationDirectory())),
  );

  server.registerTool(
    'list_spare_parts',
    {
      title: 'Ehtiyot qismlar',
      description:
        'Tavsiyalar ro‘yxati + (mavjud bo‘lsa) qoldiq va narx: stockQuantity (null = hisobga olinmaydi), price (so‘m, null = narx noma’lum).',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text({ spare_parts: await svc.listSpareParts() })),
  );

  server.registerTool(
    'get_device_contract',
    {
      title: 'Qurilma shartnomasi',
      description: 'Tumanlar lentasidagi “Shartnoma berildi” belgisi va kim berilgani. Yo‘q bo‘lsa contract null.',
      inputSchema: { id: uuidSchema },
      annotations: READ,
    },
    async ({ id }) => guard(async () => text({ id, contract: await svc.getDeviceContract(id) })),
  );

  // ------------------------------------------------------------- devices write
  server.registerTool(
    'create_device',
    {
      title: 'Yangi qurilma qabul qilish',
      description:
        'To‘liq qabul formasi bilan yangi qurilma yaratadi. Barcha maydonlarni oldindan so‘rang: yetishmaganlar MISSING_FIELDS ro‘yxati bilan qaytadi (issue ni umuman yubormasangiz — xato; “noma’lum” bo‘lsa issue="" yuboring). images — ChatGPTda biriktirilgan rasmlar.',
      inputSchema: {
        name: z.string().trim().max(160).optional().describe('Qurilma nomi/modeli (majburiy).'),
        phone: z.string().trim().max(32).optional().describe('Egasi telefoni (majburiy).'),
        issue: z
          .string()
          .max(2000)
          .optional()
          .describe('Nosozlik tavsifi (Markdown). Yuborilmasa MISSING_FIELDS; noma’lum bo‘lsa "" yuboring.'),
        serial_number: z.string().trim().max(120).optional().describe('Seriya raqami; noma’lum bo‘lsa tushirib qoldiring.'),
        owner_name: z.string().trim().max(120).optional().describe('Egasi ismi; noma’lum bo‘lsa tushirib qoldiring.'),
        organization_name: z.string().trim().max(160).optional().describe('Muassasa nomi; bo‘lmasa bo‘sh.'),
        organization_district_id: z
          .string()
          .max(64)
          .nullable()
          .optional()
          .describe('Tuman id (get_organization_directorydan); tumansiz bo‘lsa null yoki yo‘q.'),
        kind: z.enum(['phone', 'laptop', 'printer', 'monitor', 'appliance', 'other']).optional(),
        accessories: z.array(z.string().trim().min(1).max(80)).max(20).optional().describe('Qurilma bilan kelgan aksessuarlar.'),
        breakdown_at: z.iso.datetime({ offset: true }).optional().describe('Nosozlik sanasi ISO-8601.'),
        images: z.array(chatFileSchema).max(5).optional().describe('ChatGPTda foydalanuvchi biriktirgan rasmlar.'),
      },
      annotations: WRITE,
      _meta: chatFilesMeta,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const missing: { field: string; label_uz: string }[] = [];
        if (!input.name?.trim()) missing.push({ field: 'name', label_uz: 'Qurilma nomi' });
        if (!input.phone?.trim()) missing.push({ field: 'phone', label_uz: 'Egasi telefoni' });
        if (input.issue === undefined)
          missing.push({ field: 'issue', label_uz: 'Nosozlik tavsifi (noma’lum bo‘lsa bo‘sh matn yuboring)' });
        if (missing.length)
          return failure(
            'MISSING_FIELDS',
            `Yangi qurilma uchun quyidagi maydonlar yetishmaydi: ${missing.map((item) => item.label_uz).join(', ')}. Foydalanuvchidan BARCHASINI bitta xabarda so‘rang; ma’lumotni o‘ylab topmang.`,
            { missing_fields: missing },
          );
        const photoIds = input.images?.length ? await storeChatImages(input.images, 'equipment') : [];
        const parsed = equipmentSchema.parse({
          name: input.name!,
          serialNumber: input.serial_number,
          ownerName: input.owner_name,
          phone: input.phone!,
          organizationName: input.organization_name ?? '',
          organizationDistrictId: input.organization_district_id,
          issue: input.issue!,
          photoId: photoIds[0] ?? null,
          photoIds: photoIds.length ? photoIds : undefined,
          breakdownAt: input.breakdown_at,
          kind: input.kind,
          accessories: input.accessories,
        } satisfies EquipmentInput);
        const device = await svc.createDevice(parsed);
        return text({
          ok: true,
          device: deviceSummary(origin, device),
          note: 'Qurilma qabul qilindi. Buyruq raqami webda ham ko‘rinadi.',
        });
      }),
  );

  const deviceFieldsSchema = {
    name: z.string().trim().min(2).max(160).optional(),
    serial_number: z.string().trim().max(120).optional(),
    owner_name: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(32).optional(),
    organization_name: z.string().trim().max(160).optional(),
    organization_district_id: z.string().max(64).nullable().optional(),
    issue: z.string().max(2000).optional().describe('Nosozlik tavsifi (Markdown).'),
    kind: z.enum(['phone', 'laptop', 'printer', 'monitor', 'appliance', 'other']).optional(),
    accessories: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    breakdown_at: z.iso.datetime({ offset: true }).optional(),
    photo_ids: z.array(uuidSchema).max(10).optional().describe('Qurilma rasmlarining to‘liq tartibli ro‘yxati.'),
    receipt_ids: z.array(uuidSchema).max(10).optional().describe('Topshirish rasmlarining to‘liq tartibli ro‘yxati.'),
  };

  server.registerTool(
    'update_device',
    {
      title: 'Qurilmani tahrirlash',
      description:
        'Maydonlarni yangilaydi (nom, seriya, egasi, telefon, tashkilot, tavsif, tur, aksessuarlar, rasmlar). version berilsa optimistic tekshiruv bo‘ladi; berilmasa joriy versiya olinadi. Holatni ready/unrepaired qilish bu yerda emas — set_device_status (ta’mir tafsiloti bilan).',
      inputSchema: {
        id: uuidSchema,
        version: z.number().int().min(1).optional().describe('get_device dan olingan versiya.'),
        ...deviceFieldsSchema,
        repair_note: z.string().max(2000).optional().describe('Ta’mir izohi (Markdown); holatsiz izoh yangilash uchun.'),
      },
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const current = await svc.getDevice(input.id, true);
        const parsed = equipmentUpdateSchema.parse({
          version: input.version ?? current.version,
          name: input.name,
          serialNumber: input.serial_number,
          ownerName: input.owner_name,
          phone: input.phone,
          organizationName: input.organization_name,
          organizationDistrictId: input.organization_district_id,
          issue: input.issue,
          kind: input.kind,
          accessories: input.accessories,
          breakdownAt: input.breakdown_at,
          photoIds: input.photo_ids,
          receiptIds: input.receipt_ids,
          repairNote: input.repair_note,
        } satisfies EquipmentUpdate);
        const device = await svc.updateDevice(input.id, parsed);
        return text({ ok: true, device: deviceSummary(origin, device) });
      }),
  );

  server.registerTool(
    'set_device_status',
    {
      title: 'Qurilma holatini o‘zgartirish',
      description:
        'Holatni o‘zgartiradi. ready/unrepaired uchun ta’mir savollariga javob majburiy: repair_fixed (nima tuzatildi), repair_parts (nom, soni, narxi) yoki repair_no_parts=true, repair_notes. Javobsiz so‘rov REPAIR_DETAILS_REQUIRED bilan rad etiladi.',
      inputSchema: {
        id: uuidSchema,
        status: z
          .enum(EQUIPMENT_STATUSES)
          .describe('repairing|ready|unrepaired|returned.'),
        ...repairInputSchema,
      },
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.changeStatus(input.id, input.status, toRepairDetails(input));
        return text({
          ok: true,
          device: deviceSummary(origin, result.equipment),
          ...('entry' in result ? { repair_entry: repairEntryView(result.entry), stock: result.consumption } : {}),
        });
      }),
  );

  server.registerTool(
    'record_repair_entry',
    {
      title: 'Ta’mir yozuvi qo‘shish (takroriy ta’mir)',
      description:
        'Bitta ta’mir tashrifi yozuvini qo‘shadi — eski tarix saqlanadi. Avval topshirilgan (returned) qurilma qayta kelsa outcome="in_progress" bilan yozuv holatni “ta’mirda” ga qaytaradi (reopen). outcome repaired/unrepaired holatni ham yopadi.',
      inputSchema: {
        id: uuidSchema,
        outcome: z
          .enum(['in_progress', 'repaired', 'unrepaired'])
          .default('in_progress')
          .describe('in_progress = ta’mir boshlandi/qayta ochildi; repaired = tuzatildi; unrepaired = tuzatilmadi.'),
        ...repairInputSchema,
      },
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.recordRepair(input.id, toRepairDetails(input), input.outcome);
        return text({
          ok: true,
          repair_entry: repairEntryView(result.entry),
          stock: result.consumption,
          device: deviceSummary(origin, result.equipment),
          note:
            result.consumption.some((item) => item.tracked && item.after === 0)
              ? 'Diqqat: ba’zi qism qoldig‘i 0 ga tushdi.'
              : undefined,
        });
      }),
  );

  server.registerTool(
    'attach_device_images',
    {
      title: 'Qurilmaga rasm biriktirish',
      description:
        'ChatGPTda foydalanuvchi biriktirgan bir yoki bir nechta rasmni yuklab olib, qurilmaga (equipment) yoki topshirish isboti (receipt) sifatida biriktiradi. 5 MB, JPEG/PNG/WebP; mavjud galereya saqlanadi.',
      inputSchema: {
        id: uuidSchema,
        kind: z.enum(['equipment', 'receipt']).default('equipment'),
        images: z.array(chatFileSchema).min(1).max(5),
      },
      annotations: WRITE,
      _meta: chatFilesMeta,
    },
    async ({ id, kind, images }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const uploadIds = await storeChatImages(images, kind);
        const device = await svc.attachImages(id, kind, uploadIds);
        return text({
          ok: true,
          uploaded_ids: uploadIds,
          device: deviceSummary(origin, device),
          photos: (device.photos ?? []).map((photo) => ({ id: photo.id, url: imageUrl(origin, photo) })),
          receipts: (device.receipts ?? []).map((receipt) => ({ id: receipt.id, url: imageUrl(origin, receipt) })),
        });
      }),
  );

  server.registerTool(
    'archive_device',
    {
      title: 'Qurilmani arxivlash',
      description: 'Qurilmani arxivga oladi (o‘chirmaydi; QR va tarix qoladi, oddiy ro‘yxatdan tushadi).',
      inputSchema: { id: uuidSchema },
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.archiveDevice(id, true);
        return text({ ok: true, device: deviceSummary(origin, device) });
      }),
  );

  server.registerTool(
    'unarchive_device',
    {
      title: 'Qurilmani arxivdan chiqarish',
      description: 'Arxivdagi qurilmani faol ro‘yxatga qaytaradi.',
      inputSchema: { id: uuidSchema },
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.archiveDevice(id, false);
        return text({ ok: true, device: deviceSummary(origin, device) });
      }),
  );

  server.registerTool(
    'delete_device',
    {
      title: 'Qurilmani o‘chirish (tasdiq bilan)',
      description:
        'Avval confirm=false bilan chaqiring: ta’sir doirasi (qurilma, rasmlar, tarix) preview qaytadi. Foydalanuvchi tasdiqlagach confirm=true yuboring. O‘chirishni qaytarib bo‘lmaydi.',
      inputSchema: {
        id: uuidSchema,
        confirm: z.boolean().default(false).describe('true = haqiqatan o‘chirish.'),
      },
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.getDevice(id, true);
        if (!confirm)
          return text({
            confirmation_required: true,
            affected: {
              device: deviceSummary(origin, device),
              photos_deleted: (device.photos?.length ?? 0) + (device.receipts?.length ?? 0),
              history_deleted: true,
            },
            message: 'Ushbu qurilma va uning rasmlari/tarixi butunlay o‘chiriladi. Tasdiqlansa confirm=true bilan qayta chaqiring.',
          });
        await svc.deleteDevice(id);
        return text({ ok: true, deleted: true, id });
      }),
  );

  // ------------------------------------------------------------------- AI
  server.registerTool(
    'update_device_ai',
    {
      title: 'AI taklifini saqlash (qoralama)',
      description:
        'model_ai (tanilgan model) va description_ai (o‘zbekcha tavsif) ni qoralama sifatida yozadi; asosiy yozuvga administrator tasdiqlagach ko‘chadi. Javobda keyingi AI kutilayotgan qurilma ham keladi.',
      inputSchema: {
        id: uuidSchema,
        model_ai: aiModelSchema.nullish().describe(`Model nomi (max ${AI_MODEL_MAX}).`),
        description_ai: aiDescriptionSchema.nullish().describe(`Tavsif (max ${AI_DESCRIPTION_MAX}).`),
      },
      annotations: WRITE,
    },
    async ({ id, model_ai, description_ai }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = aiDraftSchema.safeParse({ model_ai, description_ai });
        if (!parsed.success)
          return failure('INVALID_INPUT', parsed.error.issues.map((issue) => issue.message).join('; '));
        const saved = await svc.updateAiDraft(id, normalizeAiDraft(parsed.data));
        if (!saved) return failure('NOT_FOUND', 'Qurilma topilmadi yoki arxivdan chiqarilgan.');
        const next = await nextMissing();
        return text({
          ok: true,
          id: saved.id,
          model_ai: saved.modelAi,
          description_ai: saved.descriptionAi,
          ai_status: saved.aiStatus,
          ai_updated_at: saved.aiUpdatedAt,
          note: 'Qoralama saqlandi; administrator webda tasdiqlagach asosiy maydonlarga ko‘chadi.',
          upstream: { total: next.total, remaining: next.remaining, with_ai: next.with_ai },
          next_device: next.device,
        });
      }),
  );

  server.registerTool(
    'approve_ai_suggestion',
    {
      title: 'AI taklifni tasdiqlash (admin)',
      description:
        'Faqat administrator. model_ai ni qurilma nomiga, description_ai ni bo‘sh bo‘lsa issue ga ko‘chiradi. Mijozning mavjud tavsifi ustiga yozilmaydi.',
      inputSchema: { id: uuidSchema },
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.approveAi(id);
        return text({ ok: true, applied: result.applied, device: deviceSummary(origin, result.equipment) });
      }),
  );

  server.registerTool(
    'reject_ai_suggestion',
    {
      title: 'AI taklifni rad etish (admin)',
      description: 'Faqat administrator. AI qoralamani rad etadi; asosiy yozuv o‘zgarmaydi.',
      inputSchema: { id: uuidSchema },
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.rejectAi(id);
        return text({ ok: true, device: deviceSummary(origin, device) });
      }),
  );

  // ------------------------------------------------------- organizations/parts write
  server.registerTool(
    'update_organization',
    {
      title: 'Tashkilotni tahrirlash',
      description: 'Tashkilot nomi va tumanni o‘zgartiradi (qurilmalar shu tashkilotda qoladi). district_id: yuborilmasa saqlanadi, null = tumansiz.',
      inputSchema: {
        id: uuidSchema,
        name: z.string().trim().min(1).max(160),
        district_id: z.string().max(64).nullable().optional(),
      },
      annotations: WRITE,
    },
    async ({ id, name, district_id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const organization = await svc.updateOrganization(id, { name, districtId: district_id });
        return text({ ok: true, organization });
      }),
  );

  server.registerTool(
    'remember_spare_parts',
    {
      title: 'Ehtiyot qismlarni eslab qolish',
      description: 'Taqirda ishlatilgan/topshirilgan qism nomlarini tavsiyalar ro‘yxatiga qo‘shadi (webdagi kabi usage oshadi).',
      inputSchema: {
        names: z.array(z.string().trim().min(2).max(80)).min(1).max(20),
      },
      annotations: WRITE,
    },
    async ({ names }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        return text({ ok: true, spare_parts: await svc.rememberSpareParts(names) });
      }),
  );

  server.registerTool(
    'update_spare_part',
    {
      title: 'Ehtiyot qism: ombor qoldig‘i/narxi (admin)',
      description:
        'Faqat administrator. stock_quantity qoldig‘i (null = hisobga olinmaydi), price — so‘mdagi narx. Ta’mir yozuvida qism ishlatilsa, qoldiq avtomatik kamayadi.',
      inputSchema: {
        id: uuidSchema,
        name: z.string().trim().min(2).max(80).optional(),
        stock_quantity: z.number().int().min(0).nullable().optional(),
        price: z.number().int().min(0).nullable().optional(),
      },
      annotations: WRITE,
    },
    async ({ id, name, stock_quantity, price }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const part = await svc.updateSparePart(id, {
          name,
          stockQuantity: stock_quantity,
          price,
        });
        return text({ ok: true, spare_part: part });
      }),
  );

  server.registerTool(
    'delete_spare_part',
    {
      title: 'Ehtiyot qismni o‘chirish (admin, tasdiq bilan)',
      description: 'Faqat administrator. Avval confirm=false preview, keyin confirm=true. Saqlangan buyruq paradagi yozuvlarga ta’sir qilmaydi.',
      inputSchema: { id: uuidSchema, confirm: z.boolean().default(false) },
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parts = await svc.listSpareParts();
        const part = parts.find((item) => item.id === id);
        if (!part) return failure('NOT_FOUND', 'Ehtiyot qism topilmadi.');
        if (!confirm)
          return text({
            confirmation_required: true,
            affected: { spare_part: part },
            message: 'Ushbu ehtiyot qism tavsiyalar ro‘yxatidan o‘chiriladi. Tasdiqlansa confirm=true yuboring.',
          });
        await svc.deleteSparePart(id);
        return text({ ok: true, deleted: true, id });
      }),
  );

  // --------------------------------------------------------------- workers (admin)
  server.registerTool(
    'list_workers',
    {
      title: 'Xodimlar (admin)',
      description: 'Faqat administrator. Ishxona xodimlari: rol (admin/usta), faollik, telefon.',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text({ workers: await svc.listWorkers() })),
  );

  server.registerTool(
    'create_worker',
    {
      title: 'Yangi xodim (admin)',
      description:
        'Faqat administrator. Telefon +998 formatida, rol admin yoki usta (worker). Parol foydalanuvchidan olingan qiymat; javobda parol qaytarilmaydi.',
      inputSchema: {
        full_name: z.string().trim().min(2).max(120),
        phone: z.string().trim().max(32),
        password: z.string().min(6).max(128),
        role: z.enum(['admin', 'worker']).default('worker').describe('worker = usta.'),
      },
      annotations: WRITE,
    },
    async ({ full_name, phone, password, role }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = workerSchema.parse({ fullName: full_name, phone, password, role });
        const worker = await svc.createWorker({
          fullName: parsed.fullName,
          phone: parsed.phone,
          role: parsed.role,
          passwordHash: await hashPassword(parsed.password),
        });
        return text({ ok: true, worker });
      }),
  );

  server.registerTool(
    'set_worker_active',
    {
      title: 'Xodim faolligi (admin)',
      description:
        'Faqat administrator. active=false bo‘lsa xodim webdan ham, MCPdan ham darhol kira olmaydi: sessiyalar va MCP tokenlar bekor bo‘ladi.',
      inputSchema: { id: uuidSchema, active: z.boolean() },
      annotations: WRITE,
    },
    async ({ id, active }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        await svc.setWorkerActive(id, active);
        return text({ ok: true, id, active });
      }),
  );

  server.registerTool(
    'reset_worker_password',
    {
      title: 'Xodim parolini yangilash (admin)',
      description:
        'Faqat administrator. Faqat usta (worker) parolini yangilaydi; xodimning web sessiyalari va MCP tokenlari darhol bekor bo‘ladi.',
      inputSchema: { id: uuidSchema, new_password: z.string().min(6).max(128) },
      annotations: WRITE,
    },
    async ({ id, new_password }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = workerPasswordSchema.parse({ password: new_password });
        await svc.resetWorkerPassword(id, await hashPassword(parsed.password));
        return text({ ok: true, id });
      }),
  );

  server.registerTool(
    'delete_worker',
    {
      title: 'Xodimni o‘chirish (admin, tasdiq bilan)',
      description:
        'Faqat administrator. Avval confirm=false preview. Xodim o‘chirilgach uning MCP va web kirishlari yopiladi; qoldirgan yozuvlari tarixda ism bilan qoladi (avtomatik “egasi” admin)',
      inputSchema: { id: uuidSchema, confirm: z.boolean().default(false) },
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const workers = await svc.listWorkers();
        const worker = workers.find((item) => item.id === id);
        if (!worker) return failure('NOT_FOUND', 'Xodim topilmadi.');
        if (!confirm)
          return text({
            confirmation_required: true,
            affected: { worker: { ...worker, role_label: roleLabel(worker.role) } },
            message: 'Ushbu xodim va uning kirishlari o‘chiriladi. Tasdiqlansa confirm=true yuboring.',
          });
        await svc.deleteWorker(id);
        return text({ ok: true, deleted: true, id });
      }),
  );

  // --------------------------------------------------------------- settings
  server.registerTool(
    'get_workspace_settings',
    {
      title: 'Servis markazi sozlamalari',
      description: 'Ishxona nomi/shahri, topshirish rasmi talabi, ovozli yordamchi va QR sahifa sozlamalari.',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text(await svc.getWorkspaceSettings())),
  );

  server.registerTool(
    'update_workspace_settings',
    {
      title: 'Sozlamalarni yangilash (admin)',
      description:
        'Faqat administrator. Nom, shahar, topshirish rasmi majburiyligi, ovozli AI, logo va QR sahifa ko‘rinishi — webdagi Sozlamalar bilan bir xil.',
      inputSchema: {
        name: z.string().trim().min(2).max(120),
        city: z.string().trim().min(2).max(80),
        require_handover_photo: z.boolean(),
        voice_assistant_enabled: z.boolean().optional(),
        logo_id: uuidSchema.nullable().optional(),
        qr_settings: z
          .object({
            showPhoto: z.boolean(),
            showTimeline: z.boolean(),
            showAcceptedBy: z.boolean(),
            theme: z.enum(['clinical', 'minimal']),
          })
          .strict()
          .optional(),
      },
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = settingsSchema.parse({
          name: input.name,
          city: input.city,
          requireHandoverPhoto: input.require_handover_photo,
          voiceAssistantEnabled: input.voice_assistant_enabled,
          logoId: input.logo_id,
          qrSettings: input.qr_settings,
        });
        return text({ ok: true, workspace: await svc.updateWorkspaceSettings(parsed) });
      }),
  );

  // --------------------------------------------------------------- profile
  server.registerTool(
    'update_my_profile',
    {
      title: 'Profilimni yangilash',
      description: 'Faqat o‘z profilingiz: ism, telefon, avatar. Boshqa foydalanuvchini tahrirlab bo‘lmaydi (id argumenti yo‘q).',
      inputSchema: {
        full_name: z.string().trim().min(2).max(120),
        phone: z.string().trim().max(32),
        avatar_id: uuidSchema.nullable().optional(),
      },
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = profileSchema.parse({
          fullName: input.full_name,
          phone: input.phone,
          avatarId: input.avatar_id,
        });
        return text({ ok: true, user: await svc.updateMyProfile(parsed) });
      }),
  );

  server.registerTool(
    'change_my_password',
    {
      title: 'Parolimni o‘zgartirish',
      description:
        'Faqat o‘z parolingiz (joriy parol tekshiriladi). Muvaffaqiyatdan keyin BARCHA MCP tokenlar bekor bo‘ladi — ChatGPTda qayta ulanish kerak. Web sessiyalar tartibi webdagidek.',
      inputSchema: {
        current_password: z.string().min(1).max(128),
        new_password: z.string().min(6).max(128),
      },
      annotations: WRITE,
    },
    async ({ current_password, new_password }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = passwordChangeSchema.parse({ currentPassword: current_password, newPassword: new_password });
        const credential = await repo.userByPhone(actor.phone);
        const valid = credential
          ? await verifyPassword(parsed.currentPassword, credential.passwordHash)
          : await verifyPassword(parsed.currentPassword, DUMMY_PASSWORD_HASH);
        if (!credential || !valid || credential.id !== actor.id)
          return failure('INVALID_PASSWORD', 'Joriy parol noto‘g‘ri.');
        await svc.changeMyPassword(await hashPassword(parsed.newPassword));
        return text({
          ok: true,
          note: 'Parol o‘zgardi. Barcha MCP tokenlar bekor qilindi — ChatGPTda connectorni qayta ulang.',
        });
      }),
  );

  server.registerTool(
    'disconnect_mcp',
    {
      title: 'MCP ulanishni uzish',
      description:
        'Joriy ChatGPT ulanishining tokenlarini (all_clients=true bo‘lsa barcha MCP tokenlaringizni) darhol bekor qiladi. Keyin qayta ulanish kerak bo‘ladi.',
      inputSchema: {
        all_clients: z.boolean().default(false).describe('true = barcha qurilmalardagi MCP tokenlar.'),
      },
      annotations: DESTRUCTIVE,
    },
    async ({ all_clients }) =>
      guard(async () => {
        await svc.disconnectMcp(all_clients ? null : clientId);
        return text({
          ok: true,
          note: 'Tokenlar bekor qilindi. Davom etish uchun ChatGPTda MCPni qayta ulang.',
        });
      }),
  );

  // --------------------------------------------------------------- contract & topics (admin)
  server.registerTool(
    'set_device_contract',
    {
      title: 'Shartnoma belgisini qo‘yish (admin)',
      description:
        'Faqat administrator (tumanlar lentasi bilan bir xil). issued=true — “Shartnoma berildi” (sana serverdan), note izoh; correct=true — qayta berish sanasi bilan.',
      inputSchema: {
        id: uuidSchema,
        issued: z.boolean(),
        note: z.string().trim().max(2000).optional(),
        correct: z.literal(true).optional().describe('Mavjud shartnomani yangi sana bilan qayta berish.'),
      },
      annotations: WRITE,
    },
    async ({ id, issued, note, correct }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const contract = await svc.setDeviceContract(id, { issued, note, correct });
        return text({ ok: true, contract });
      }),
  );

  const topicDistrictSchema = z
    .string()
    .max(64)
    .describe(`Tuman id yoki "${TOPICS_UNASSIGNED}" (hudud ko‘rsatilmagan).`);

  server.registerTool(
    'list_topic_districts',
    {
      title: 'Tumanlar lentasi: tumanlar (admin)',
      description: 'Faqat administrator. Tuman bo‘yicha tashkilot/qurilma/faol/o‘qilmagan sonlari.',
      inputSchema: {},
      annotations: READ,
    },
    async () => guard(async () => text({ districts: await svc.topicDistricts() })),
  );

  server.registerTool(
    'list_topic_organizations',
    {
      title: 'Tuman lentasi: tashkilotlar (admin)',
      description: 'Faqat administrator. Tanlangan tumandagi tashkilotlar (sahifalab, qidiruv bilan).',
      inputSchema: {
        district_id: topicDistrictSchema,
        page: z.number().int().min(1).max(10_000).default(1),
        query: z.string().trim().max(160).default(''),
      },
      annotations: READ,
    },
    async ({ district_id, page, query }) =>
      guard(async () =>
        text({
          organizations: await svc.topicOrganizations(
            district_id === TOPICS_UNASSIGNED ? null : district_id,
            page,
            query,
          ),
        }),
      ),
  );

  server.registerTool(
    'list_topic_messages',
    {
      title: 'Tuman lentasi: xabarlar (admin)',
      description:
        'Faqat administrator. Tuman/tashkilot doirasidagi qurilmalar oqimi (status va shartnoma filtri, qidiruv). organization_id: "_all" = barcha tashkilotlar, "_no_org" = tashkilotsiz.',
      inputSchema: {
        district_id: topicDistrictSchema,
        organization_id: z
          .string()
          .max(80)
          .describe(`Tashkilot UUID, "${TOPICS_ALL_ORGANIZATIONS}" yoki "${TOPICS_NO_ORGANIZATION}".`),
        before: z.string().regex(/^\d{1,16}$/).optional().describe('Keyset cursor (oldingi sahifa oxirgi buyruq raqami).'),
        query: z.string().trim().max(160).default(''),
        status: z.enum(EQUIPMENT_STATUSES).optional(),
        contract: z.enum(['issued', 'pending']).optional(),
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: READ,
    },
    async ({ district_id, organization_id, before, query, status, contract, limit }) =>
      guard(async () => {
        const scope: TopicScope = {
          districtId: district_id === TOPICS_UNASSIGNED ? null : district_id,
          organizationId:
            organization_id === TOPICS_ALL_ORGANIZATIONS
              ? undefined
              : organization_id === TOPICS_NO_ORGANIZATION
                ? null
                : organization_id,
        } as TopicScope;
        return text({
          messages: await svc.topicMessages({ scope, before, search: query, status, contract, limit }),
        });
      }),
  );

  server.registerTool(
    'mark_topic_read',
    {
      title: 'Lentada o‘qilgan deb belgilash (admin)',
      description:
        'Faqat administrator. device_id+version bersangiz bitta qurilmani, aks holda tuman/tashkilot doirasini o‘qilgan deb belgilaydi.',
      inputSchema: {
        device_id: uuidSchema.optional(),
        version: z.number().int().min(1).optional(),
        district_id: topicDistrictSchema.optional(),
        organization_id: z.string().max(80).optional(),
      },
      annotations: WRITE,
    },
    async ({ device_id, version, district_id, organization_id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        if (device_id) {
          await svc.markTopicRead(device_id, version ?? 1);
          return text({ ok: true, device_id });
        }
        if (!district_id || !organization_id)
          return failure('INVALID_INPUT', 'device_id yoki district_id+organization_id dan birini yuboring.');
        const through = new Date().toISOString();
        const marked = await svc.markTopicScopeRead(
          {
            districtId: district_id === TOPICS_UNASSIGNED ? null : district_id,
            organizationId: organization_id === TOPICS_NO_ORGANIZATION ? null : organization_id,
          },
          through,
        );
        return text({ ok: true, marked, through });
      }),
  );

  // --------------------------------------------------------------- audit (admin)
  server.registerTool(
    'list_audit_log',
    {
      title: 'Audit jurnal (admin)',
      description:
        'Faqat administrator. Kim, qachon, nima qildi: action, entity, oldingi/keyingi qiymatlar, manba (web/mcp), MCP klient. Filtrlar: entity_type, entity_id, actor_id, source, action.',
      inputSchema: {
        page: z.number().int().min(1).max(10_000).default(1),
        limit: z.number().int().min(1).max(100).default(20),
        entity_type: z.string().max(60).optional(),
        entity_id: z.string().max(80).optional(),
        actor_id: uuidSchema.optional(),
        source: z.enum(['web', 'mcp']).optional(),
        action: z.string().max(80).optional(),
      },
      annotations: READ,
    },
    async (input) =>
      guard(async () =>
        text(
          await svc.listAudit({
            page: input.page,
            limit: input.limit,
            entityType: input.entity_type,
            entityId: input.entity_id,
            actorId: input.actor_id,
            source: input.source,
            action: input.action,
          }),
        ),
      ),
  );

  // --------------------------------------------------------------- resources
  server.registerResource(
    'app-context',
    'usta://app-context',
    {
      title: 'Ustaxona konteksti',
      description: 'Domen, holatlar, schema maydonlari va joriy rol huquqlari (Markdown).',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'text/markdown', text: buildAppContext(actor).text }],
    }),
  );

  server.registerResource(
    'device',
    new ResourceTemplate('usta://device/{id}', { list: undefined }),
    {
      title: 'Qurilma yozuvi',
      description: 'Bitta qurilmaning JSON yozuvi (ta’mir tarixi bilan).',
      mimeType: 'application/json',
    },
    async (uri, { id }) => {
      const deviceId = Array.isArray(id) ? id[0] : id;
      try {
        const device = await svc.getDevice(deviceId, true);
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify(
                { ...deviceSummary(origin, device), repair_entries: (device.repairEntries ?? []).map(repairEntryView) },
                null,
                2,
              ),
            },
          ],
        };
      } catch (error) {
        const message = error instanceof AppError ? error.message : 'Qurilma topilmadi.';
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: 'application/json',
              text: JSON.stringify({ error: { code: 'NOT_FOUND', message } }),
            },
          ],
        };
      }
    },
  );

  return server;
}

/** The first photo as base64, when it exists and is small enough to inline. */
async function inlinePhoto(repo: Repository, device: Equipment) {
  if (!device.photoUrl || !device.publicToken) return null;
  try {
    const upload = await repo.publicPhotoUpload(device.publicToken);
    if (!upload) return null;
    const stored = await readUploadImage(upload);
    if (!stored || stored.bytes.byteLength > MAX_INLINE_IMAGE_BYTES) return null;
    return { data: Buffer.from(stored.bytes).toString('base64'), mime: stored.mime };
  } catch {
    // A missing R2 object or a dead imgbb URL must not fail the whole tool call:
    // the URL in the text block is still usable by the client.
    return null;
  }
}
