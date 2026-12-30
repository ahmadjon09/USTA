import 'server-only';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Repository } from '../repository';
import type { Equipment, EquipmentInput, User } from '@/lib/types';
import { readUploadImage } from '../image-store';
import { aiDescriptionSchema, aiDraftSchema, aiModelSchema, normalizeAiDraft } from '../ai-fields';
import { AI_MODEL_MAX, AI_DESCRIPTION_MAX, AI_SOURCE_MCP } from '@/lib/ai-fields';
import { equipmentSchema } from '@/lib/validation';
import { notifyTelegramOfIntake } from '../telegram';

/**
 * Tools exposed to an MCP client (ChatGPT connectors, Claude, mcp-remote).
 *
 * `create_device` is the explicit real-record write path for an administrator
 * or worker with `mcp:write`; it uses the same validated intake repository as
 * the web app and writes the usual created audit entry. `update_device_ai` is
 * different: it only reaches AI/attribution/audit columns and remains an
 * administrator-only draft. Approval, rejection and subsequent repair-status
 * changes stay in the app.
 */
export interface McpContext {
  repo: Repository;
  workspaceId: string;
  /** Absolute origin of this deployment, used to build image URLs. */
  origin: string;
  /** The account that authorized this OAuth connection. */
  actor: User;
  /** OAuth scopes are checked again at the write boundary, not just at login. */
  scope: string;
  clientId?: string;
  clientName?: string;
}

/** Base64 images are heavy; keep the smallest useful ones. */
const MAX_INLINE_IMAGE_BYTES = 1_200_000;

const DEVICE_LIST_LIMIT_DEFAULT = 15;
const DEVICE_LIST_LIMIT_MAX = 50;
const DEVICE_SEARCH_MAX = 100;

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
});

/** Tool failures carry a machine-readable code next to the human message. */
const failure = (code: string, message: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message } }, null, 2) }],
});

/** Absolute, token-scoped photo URL: the connector can fetch it without auth. */
function publicPhotoUrl(origin: string, device: Equipment) {
  if (!device.photoUrl || !device.publicToken) return null;
  return `${origin}/api/public/${device.publicToken}/photo`;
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
    // The workshop's real record. `model` mirrors `name` (the app has no
    // separate model column); the AI suggestion lives in `model_ai` only.
    name: device.name,
    model: device.name,
    kind: device.kind,
    repair_status: device.status,
    serial_number: device.serialNumber,
    owner_name: device.ownerName,
    phone: device.phone,
    organization: device.organizationId
      ? { id: device.organizationId, name: device.organizationName || null, district_id: device.organizationDistrictId ?? null }
      : null,
    organization_name: device.organizationName || null,
    organization_district_id: device.organizationDistrictId ?? null,
    issue: device.issue,
    repair_note: device.repairNote ?? '',
    accessories: device.accessories ?? [],
    accepted_by: acceptedBy,
    accepted_by_name: device.createdByName || null,
    accepted_at: device.createdAt,
    updated_at: device.updatedAt,
    repaired_at: device.repairedAt ?? null,
    unrepaired_at: device.unrepairedAt ?? null,
    returned_at: device.returnedAt ?? null,
    archived_at: device.archivedAt ?? null,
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
      ? {
          id: device.aiActorId ?? null,
          full_name: device.aiActorName,
          phone: device.aiActorPhone ?? null,
        }
      : null,
    ai_reviewer: device.aiReviewerName
      ? {
          id: device.aiReviewerId ?? null,
          full_name: device.aiReviewerName,
          phone: device.aiReviewerPhone ?? null,
        }
      : null,
    image_url: publicPhotoUrl(origin, device),
  };
}

/**
 * Progress of the AI backfill plus the next device that still has no text.
 *
 * Two cheap `LIMIT 1` queries: how many active devices exist and how many are
 * still empty. The queue is oldest-accepted-first, so a person (or the model)
 * walking the registry by hand always sees the same order.
 */
async function nextMissing(repo: Repository, workspaceId: string, origin: string) {
  const [all, missing] = await Promise.all([
    repo.listEquipment(workspaceId, { page: 1, limit: 1 }),
    repo.listEquipment(workspaceId, { page: 1, limit: 1, sort: 'oldest', onlyMissingAi: true }),
  ]);
  const device = missing.items[0];
  return {
    total: all.total,
    remaining: missing.total,
    with_ai: Math.max(all.total - missing.total, 0),
    done: missing.total === 0,
    device: device ? deviceSummary(origin, device) : null,
  };
}

export function createMcpServer(context: McpContext) {
  const { repo, workspaceId, origin, actor, scope, clientId, clientName } = context;
  const server = new McpServer(
    { name: 'ustaxona-mcp', version: '1.0.0' },
    {
      capabilities: { tools: {} },
      instructions: [
        'Ustaxona is a repair-workshop registry. When the user explicitly asks to register a new device,',
        'create_device writes the real intake record for an administrator or worker with mcp:write.',
        'Use only facts supplied by the user; never invent serial numbers, phone numbers or customer names.',
        'create_device accepts snake_case intake fields, starts the record as repairing and writes a created',
        'audit entry. photo_id/photo_ids refer only to existing workspace uploads; the tool does not upload images.',
        'update_device_ai is different and remains administrator-only: it saves model_ai/description_ai as a draft,',
        'never creates or changes the real record, and an administrator approves or rejects it inside the app.',
        'For search: search_devices(query) finds a device by name/model, serial number, customer name or phone,',
        'order number or organization. For AI backfill: next_device_ai() returns the next device without AI text,',
        'get_device(id) shows the record and photo, then update_device_ai(id, model_ai, description_ai) saves the draft.',
        'update_device_ai answers with the next missing device, so keep going until device is null. Never repeat a',
        'device that already has model_ai/description_ai unless the user asks. Write description_ai in Uzbek',
        '(Latin script), one or two short factual sentences; write model_ai as the recognised model name.',
      ].join(' '),
    },
  );

  /**
   * Shared body of `list_devices` and `search_devices`.
   *
   * `query` is handed to the same SQL/LIKE search the web app uses (name/model,
   * serial number, customer name and phone, order number, organization), so the
   * connector finds a device by whatever the person remembers about it.
   */
  const pageDevices = async (input: {
    limit: number;
    offset: number;
    only_missing_ai: boolean;
    query?: string;
    contract_issued?: boolean;
    archived?: boolean;
  }) => {
    const { limit, offset, only_missing_ai, query, contract_issued, archived } = input;
    const raw = query?.trim() ?? '';
    // Phones are stored in `search_text` as digits only (`998901234567`), so a
    // human-typed `90 123 45 67` would never match. When the text is a
    // phone-shaped number (digits, spaces and separators, no letters) the
    // compact form is searched instead.
    const digits = raw.replace(/[^0-9]/g, '');
    const phoneLike = digits.length >= 5 && /^[0-9\s()+-]+$/.test(raw);
    const search = raw ? (phoneLike ? digits : raw) : undefined;
    const page = Math.floor(offset / limit) + 1;
    const result = await repo.listEquipment(workspaceId, {
      page,
      limit,
      sort: 'newest',
      onlyMissingAi: only_missing_ai,
      contractIssued: contract_issued,
      archived,
      search,
    });
    const skip = offset - (page - 1) * limit;
    const items = result.items
      .slice(skip, skip + limit)
      .map((device) => deviceSummary(origin, device));
    return text({
      total: result.total,
      offset,
      limit,
      query: search ?? null,
      only_missing_ai,
      contract_issued: contract_issued ?? null,
      archived: archived ?? false,
      count: items.length,
      has_more: offset + items.length < result.total,
      devices: items,
    });
  };

  const pagingSchema = {
    limit: z
      .number()
      .int()
      .min(1)
      .max(DEVICE_LIST_LIMIT_MAX)
      .default(DEVICE_LIST_LIMIT_DEFAULT)
      .describe(`Page size (1-${DEVICE_LIST_LIMIT_MAX}, default ${DEVICE_LIST_LIMIT_DEFAULT}).`),
    offset: z.number().int().min(0).max(100_000).default(0).describe('How many devices to skip.'),
    only_missing_ai: z
      .boolean()
      .default(false)
      .describe('Only devices with neither model_ai nor description_ai.'),
    contract_issued: z
      .boolean()
      .optional()
      .describe('Filter by the feed contract state: true = Shartnoma berildi.'),
    archived: z
      .boolean()
      .optional()
      .describe('False (default) lists active devices; true lists archived devices.'),
  };

  const querySchema = z
    .string()
    .trim()
    .min(1)
    .max(DEVICE_SEARCH_MAX)
    .describe(
      'Free text: device name/model, serial number, customer name or phone, order number or organization.',
    );

  // Reuse the exact web-intake validators rather than maintaining a second,
  // potentially weaker MCP contract. Snake_case is the MCP wire format; the
  // handler maps it back to EquipmentInput for the shared repository.
  const createDeviceInputSchema = z
    .object({
      name: equipmentSchema.shape.name,
      serial_number: equipmentSchema.shape.serialNumber,
      owner_name: equipmentSchema.shape.ownerName,
      phone: equipmentSchema.shape.phone,
      organization_name: equipmentSchema.shape.organizationName,
      organization_district_id: equipmentSchema.shape.organizationDistrictId,
      issue: equipmentSchema.shape.issue,
      photo_id: equipmentSchema.shape.photoId,
      photo_ids: equipmentSchema.shape.photoIds,
      breakdown_at: equipmentSchema.shape.breakdownAt,
      kind: equipmentSchema.shape.kind,
      accessories: equipmentSchema.shape.accessories,
    })
    .strict();

  server.registerTool(
    'list_devices',
    {
      title: 'List devices',
      description:
        'Page through the devices of this workshop. Returns the real record (name/model, order number, repair status) next to the AI suggestion (model_ai, description_ai, ai_status) and a public image URL. Add query to search, or only_missing_ai=true to find devices that still have no AI text.',
      inputSchema: {
        ...pagingSchema,
        query: querySchema
          .optional()
          .describe(
            'Optional search text: device name/model, serial number, customer name or phone, order number or organization.',
          ),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    pageDevices,
  );

  server.registerTool(
    'search_devices',
    {
      title: 'Search devices',
      description:
        'Search this workshop by anything the person can remember: device/model name, serial number, customer name, phone number, order number or organization. Same payload as list_devices. Returns matching devices with their real record, the AI suggestion and a public image URL.',
      inputSchema: {
        query: querySchema,
        limit: pagingSchema.limit,
        offset: pagingSchema.offset,
        only_missing_ai: pagingSchema.only_missing_ai,
        contract_issued: pagingSchema.contract_issued,
        archived: pagingSchema.archived,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    pageDevices,
  );

  server.registerTool(
    'next_device_ai',
    {
      title: 'Next device without AI text',
      description:
        'The next device that still has no AI suggestion, oldest accepted first, plus the progress counters. Call it, read the photo with get_device, save with update_device_ai, then call it again: that walks the whole registry one device at a time until device is null.',
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => text(await nextMissing(repo, workspaceId, origin)),
  );

  server.registerTool(
    'get_device',
    {
      title: 'Get one device',
      description:
        'Full record of one device plus its photo. The image is returned as an image content block when it is small enough, and always as a public URL. Read the photo before writing a suggestion.',
      inputSchema: {
        id: z.string().uuid().describe('Device id (UUID) from list_devices.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const [device, contract] = await Promise.all([
        repo.getEquipment(workspaceId, id, { includeArchived: true }),
        repo.getTopicContract(workspaceId, id),
      ]);
      if (!device) return failure('NOT_FOUND', 'Qurilma topilmadi.');
      const payload = {
        ...deviceSummary(origin, device),
        contract,
        ai_actions: device.aiActions ?? [],
        photos: device.photos.map((photo) => `${origin}/api/public/${device.publicToken}/photo`),
      };
      const inline = await inlinePhoto(repo, device);
      return {
        content: [
          { type: 'text' as const, text: JSON.stringify(payload, null, 2) },
          ...(inline ? [{ type: 'image' as const, data: inline.data, mimeType: inline.mime }] : []),
        ],
      };
    },
  );

  server.registerTool(
    'create_device',
    {
      title: 'Create a real device record',
      description: [
        'Create a new real equipment intake record for this workshop. Requires mcp:write and an admin or worker role.',
        'Uses the same validation and atomic created-audit path as the web app. The initial status is repairing.',
        'Input fields use snake_case: name, serial_number, owner_name, phone, organization_name,',
        'organization_district_id, issue, photo_id, photo_ids, breakdown_at, kind and accessories.',
        'photo_id/photo_ids refer only to existing workspace upload IDs; new images are not uploaded by this tool.',
      ].join(' '),
      inputSchema: createDeviceInputSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      const hasWriteScope = scope.split(/[\s,]+/).includes('mcp:write');
      const canCreate =
        actor.active &&
        (actor.role === 'admin' || actor.role === 'worker') &&
        actor.workspaceId === workspaceId;
      if (!hasWriteScope || !canCreate)
        return failure(
          'FORBIDDEN',
          'Bu amal uchun mcp:write scope, faol admin/worker roli va mos workspace kerak.',
        );
      const parsed = createDeviceInputSchema.safeParse(input);
      if (!parsed.success)
        return failure(
          'INVALID_INPUT',
          parsed.error.issues.map((issue) => issue.message).join('; '),
        );
      const data = parsed.data;
      const item: EquipmentInput = {
        name: data.name,
        serialNumber: data.serial_number,
        ownerName: data.owner_name,
        phone: data.phone,
        organizationName: data.organization_name,
        organizationDistrictId: data.organization_district_id,
        issue: data.issue,
        photoId: data.photo_id,
        photoIds: data.photo_ids,
        breakdownAt: data.breakdown_at,
        kind: data.kind,
        accessories: data.accessories,
      };
      const saved = await repo.createEquipment(actor, item);
      notifyTelegramOfIntake(workspaceId, { name: saved.name, orderNumber: saved.orderNumber });
      return text({
        ok: true,
        ...deviceSummary(origin, saved),
        photos: saved.photos.map((photo) => `${origin}/api/public/${saved.publicToken}/photo`),
        note: 'Created as a real equipment record with status repairing and a created audit entry.',
      });
    },
  );

  server.registerTool(
    'update_device_ai',
    {
      title: 'Save an AI suggestion',
      description: [
        'Write model_ai (recognised model/name) and description_ai (short Uzbek description) for one device.',
        `Limits: ${AI_MODEL_MAX} and ${AI_DESCRIPTION_MAX} characters, HTML is stripped.`,
        "The values are stored as ai_status='draft' and the real record is never modified;",
        'an administrator approves or rejects the draft in the web app.',
      ].join(' '),
      inputSchema: {
        id: z.string().uuid().describe('Device id (UUID).'),
        model_ai: aiModelSchema
          .nullish()
          .describe(`Model/name you recognised (max ${AI_MODEL_MAX} characters).`),
        description_ai: aiDescriptionSchema
          .nullish()
          .describe(`Description in Uzbek Latin script (max ${AI_DESCRIPTION_MAX} characters).`),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ id, model_ai, description_ai }) => {
      // OAuth read-only tokens and worker accounts must never reach the AI
      // write statement, even if a client calls this tool directly.
      if (actor.role !== 'admin' || !scope.split(/[\s,]+/).includes('mcp:write'))
        return failure('FORBIDDEN', 'Bu amal uchun mcp:write scope va admin roli kerak.');
      // The full draft schema re-checks the pair (at least one field with text)
      // and returns field-level messages, which the client can show to the user.
      const parsed = aiDraftSchema.safeParse({ model_ai, description_ai });
      if (!parsed.success)
        return failure('INVALID_INPUT', parsed.error.issues.map((i) => i.message).join('; '));
      const draft = normalizeAiDraft(parsed.data);
      const saved = await repo.updateEquipmentAi(workspaceId, id, draft, AI_SOURCE_MCP, {
        actor,
        clientId,
        clientName,
      });
      if (!saved)
        return failure(
          'NOT_FOUND',
          'Qurilma topilmadi yoki arxivdan chiqarilgan. Avval list_devices bilan id ni tekshiring.',
        );
      // Hand the walk over without another round trip: the caller immediately
      // sees which device is next and how much of the registry is left.
      const next = await nextMissing(repo, workspaceId, origin);
      return text({
        ok: true,
        id: saved.id,
        model_ai: saved.modelAi,
        description_ai: saved.descriptionAi,
        ai_status: saved.aiStatus,
        ai_updated_at: saved.aiUpdatedAt,
        ai_source: saved.aiSource,
        ai_account: saved.aiClientId || saved.aiClientName
          ? { client_id: saved.aiClientId ?? null, client_name: saved.aiClientName ?? null, source: saved.aiSource }
          : null,
        ai_actor: saved.aiActorName
          ? { id: saved.aiActorId ?? null, full_name: saved.aiActorName, phone: saved.aiActorPhone ?? null }
          : null,
        ai_reviewer: saved.aiReviewerName
          ? { id: saved.aiReviewerId ?? null, full_name: saved.aiReviewerName, phone: saved.aiReviewerPhone ?? null }
          : null,
        note: "Saqlandi. Ma'lumot qoralama (draft) sifatida turadi va administrator tasdiqlagach asosiy maydonlarga ko‘chadi.",
        upstream: { total: next.total, remaining: next.remaining, with_ai: next.with_ai },
        next_device: next.device,
      });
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
