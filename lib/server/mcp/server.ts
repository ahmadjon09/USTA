import 'server-only';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Repository } from '../repository';
import type { Equipment } from '@/lib/types';
import { readUploadImage } from '../image-store';
import { aiDescriptionSchema, aiDraftSchema, aiModelSchema, normalizeAiDraft } from '../ai-fields';
import { AI_MODEL_MAX, AI_DESCRIPTION_MAX, AI_SOURCE_MCP } from '@/lib/ai-fields';

/**
 * Tools exposed to an MCP client (ChatGPT connectors, Claude, mcp-remote).
 *
 * Hard rule: no tool writes the real record. `update_device_ai` only reaches the
 * `*_ai` columns of migration 0020 (`repo.updateEquipmentAi`), and an
 * administrator merges or discards the draft inside the app. A connector can
 * therefore never change a customer's name, phone, issue text, photos or the
 * repair status - it can only propose text.
 */
export interface McpContext {
  repo: Repository;
  workspaceId: string;
  /** Absolute origin of this deployment, used to build image URLs. */
  origin: string;
  clientName?: string;
}

/** Base64 images are heavy; keep the smallest useful ones. */
const MAX_INLINE_IMAGE_BYTES = 1_200_000;

const DEVICE_LIST_LIMIT_DEFAULT = 15;
const DEVICE_LIST_LIMIT_MAX = 50;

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
  return {
    id: device.id,
    order_number: device.orderNumber,
    // The workshop's real record. `model` mirrors `name` (the app has no
    // separate model column); the AI suggestion lives in `model_ai` only.
    name: device.name,
    model: device.name,
    kind: device.kind,
    repair_status: device.status,
    model_ai: device.modelAi ?? null,
    description_ai: device.descriptionAi ?? null,
    ai_status: device.aiStatus ?? 'none',
    ai_updated_at: device.aiUpdatedAt ?? null,
    ai_source: device.aiSource ?? null,
    image_url: publicPhotoUrl(origin, device),
  };
}

export function createMcpServer(context: McpContext) {
  const { repo, workspaceId, origin } = context;
  const server = new McpServer(
    { name: 'ustaxona-mcp', version: '1.0.0' },
    {
      capabilities: { tools: {} },
      instructions: [
        'Ustaxona is a repair-workshop registry. Each device already has a real record written by staff.',
        'You may only write the AI fields: model_ai and description_ai. They are stored as a draft and',
        'an administrator approves or rejects them inside the web app. Never invent serial numbers,',
        'phone numbers or customer names, and never claim a draft is already saved as real data.',
        'Workflow: list_devices(only_missing_ai=true) -> get_device(id) to look at the photo ->',
        'update_device_ai(id, model_ai, description_ai). Write description_ai in Uzbek (Latin script),',
        'one or two short factual sentences about what is visible in the photo.',
      ].join(' '),
    },
  );

  server.registerTool(
    'list_devices',
    {
      title: 'List devices',
      description:
        'Page through the devices of this workshop. Returns the real record (name/model, order number, repair status) next to the AI suggestion (model_ai, description_ai, ai_status) and a public image URL. Use only_missing_ai=true to find devices that still have no AI text.',
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(DEVICE_LIST_LIMIT_MAX)
          .default(DEVICE_LIST_LIMIT_DEFAULT)
          .describe(
            `Page size (1-${DEVICE_LIST_LIMIT_MAX}, default ${DEVICE_LIST_LIMIT_DEFAULT}).`,
          ),
        offset: z
          .number()
          .int()
          .min(0)
          .max(100_000)
          .default(0)
          .describe('How many devices to skip.'),
        only_missing_ai: z
          .boolean()
          .default(false)
          .describe('Only devices with neither model_ai nor description_ai.'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, offset, only_missing_ai }) => {
      const page = Math.floor(offset / limit) + 1;
      const result = await repo.listEquipment(workspaceId, {
        page,
        limit,
        sort: 'newest',
        onlyMissingAi: only_missing_ai,
      });
      const skip = offset - (page - 1) * limit;
      const items = result.items
        .slice(skip, skip + limit)
        .map((device) => deviceSummary(origin, device));
      return text({
        total: result.total,
        offset,
        limit,
        count: items.length,
        has_more: offset + items.length < result.total,
        devices: items,
      });
    },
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
      const device = await repo.getEquipment(workspaceId, id, { includeArchived: true });
      if (!device) return failure('NOT_FOUND', 'Qurilma topilmadi.');
      const payload = {
        ...deviceSummary(origin, device),
        serial_number: device.serialNumber,
        owner_name: device.ownerName,
        organization: device.organizationName || null,
        issue: device.issue,
        repair_note: device.repairNote,
        accessories: device.accessories,
        accepted_at: device.createdAt,
        updated_at: device.updatedAt,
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
      // The full draft schema re-checks the pair (at least one field with text)
      // and returns field-level messages, which the client can show to the user.
      const parsed = aiDraftSchema.safeParse({ model_ai, description_ai });
      if (!parsed.success)
        return failure('INVALID_INPUT', parsed.error.issues.map((i) => i.message).join('; '));
      const draft = normalizeAiDraft(parsed.data);
      const saved = await repo.updateEquipmentAi(workspaceId, id, draft, AI_SOURCE_MCP);
      if (!saved)
        return failure(
          'NOT_FOUND',
          'Qurilma topilmadi yoki arxivdan chiqarilgan. Avval list_devices bilan id ni tekshiring.',
        );
      return text({
        ok: true,
        id: saved.id,
        model_ai: saved.modelAi,
        description_ai: saved.descriptionAi,
        ai_status: saved.aiStatus,
        ai_updated_at: saved.aiUpdatedAt,
        ai_source: saved.aiSource,
        note: "Saqlandi. Ma'lumot qoralama (draft) sifatida turadi va administrator tasdiqlagach asosiy maydonlarga ko‘chadi.",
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
