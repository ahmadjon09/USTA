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
  gfmDocument,
  gfmInline,
  gfmKeyValue,
  gfmNotice,
  gfmTable,
  gfmTableFromObjects,
  type GfmColumn,
} from './markdown';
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
 * id or role argument.
 *
 * Prompt policy (audited by `tests/mcp-prompts.test.ts`):
 * 1. Every title, description and field description is written in clear,
 *    strict English — the model must not have to translate a prompt before it
 *    can follow it.
 * 2. Every tool that changes data says so in its first sentence and requires
 *    the user's explicit confirmation before it is called. Destructive tools
 *    additionally use a two-step `confirm=false` preview → `confirm=true`
 *    protocol that the server enforces.
 * 3. Every tool answers with two views of the same data: the JSON payload in
 *    `content[0].text` (plus `structuredContent`, described by `outputSchema`)
 *    and a `markdown` field holding the same data as GitHub Flavored Markdown.
 *    Tables in that field are built with `lib/server/mcp/markdown.ts`, so a
 *    stray `|` or a line break can never break the layout.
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

/**
 * Output schema shared by every tool. Each tool returns a JSON object; the
 * optional keys are the contract the model can rely on:
 * - `ok`      — `true` when a mutating call was applied;
 * - `markdown`— the same payload as GitHub Flavored Markdown (tables included);
 * - `error`   — `{ code, message }` on a failed call (also `isError: true`).
 * `.loose()` keeps tool-specific properties legal.
 */
export const toolOutputSchema = z
  .object({
    ok: z.boolean().optional(),
    markdown: z.string().optional(),
    error: z.object({ code: z.string(), message: z.string() }).loose().optional(),
  })
  .loose()
  .describe(
    'JSON object. `markdown` repeats the payload as GitHub Flavored Markdown (tables are layout-safe); `error` is set when the call failed.',
  );

/** One device row, as every list and detail tool returns it. */
const deviceSummarySchema = z
  .object({
    id: z.string(),
    order_number: z.string(),
    short_id: z.string(),
    name: z.string(),
    repair_status: z.string(),
    phone: z.string(),
    owner_name: z.string(),
    organization_name: z.string().nullable(),
    issue: z.string(),
    repair_note: z.string(),
    accepted_at: z.string(),
    archived_at: z.string().nullable(),
    version: z.number().int(),
    image_url: z.string().nullable(),
  })
  .loose()
  .describe('One device record; the Markdown view of it is in the `markdown` property.');

/** A page of devices: `list_devices`, `search_devices`, `export_devices`. */
const devicePageOutputSchema = toolOutputSchema.extend({
  total: z.number().int().describe('Records matching the filters.'),
  count: z.number().int().describe('Records in this page.'),
  has_more: z.boolean().describe('true = another page follows.'),
  devices: z.array(deviceSummarySchema).describe('The page.'),
});

/** A single device answer: the mutating device tools and `get_device`. */
const deviceOutputSchema = toolOutputSchema.extend({
  ok: z.literal(true),
  device: deviceSummarySchema,
});

/** A device record at the top level: `get_device`, `find_device_by_code`. */
const deviceRecordOutputSchema = toolOutputSchema.extend(deviceSummarySchema.shape);

/** A mutating answer that confirms one applied change. */
const okOutputSchema = toolOutputSchema.extend({ ok: z.literal(true) });

/** One export page: a snapshot, the cursor and the rows. */
const exportPageOutputSchema = toolOutputSchema.extend({
  snapshot: z.string(),
  next_cursor: z.string().nullable(),
  items: z.array(deviceSummarySchema),
});

/** The dashboard counters. */
const summaryOutputSchema = toolOutputSchema.extend({
  total: z.number().int(),
  repairing: z.number().int(),
  ready: z.number().int(),
  unrepaired: z.number().int(),
  returned: z.number().int(),
  thisMonth: z.number().int(),
  weekReceived: z.number().int(),
  weekReturned: z.number().int(),
  daily: z.array(
    z.object({ date: z.string(), received: z.number().int(), returned: z.number().int() }).loose(),
  ),
});

/** The account behind the connection. */
const profileOutputSchema = toolOutputSchema.extend({
  id: z.string(),
  full_name: z.string(),
  phone: z.string(),
  role: z.string(),
  scopes: z.array(z.string()),
});

/** The domain reference of `get_app_context`. */
const appContextOutputSchema = toolOutputSchema.extend({
  app: z.string(),
  user: z.object({ id: z.string(), full_name: z.string(), role: z.string() }).loose(),
  entities: z.record(z.string(), z.unknown()),
  status_transitions: z.array(z.object({ transition: z.string(), rule: z.string() }).loose()),
  rules: z.array(z.object({ name: z.string(), rule: z.string() }).loose()),
  your_permissions: z.object({ role: z.string(), can: z.array(z.string()) }).loose(),
});

/** The AI-draft queue pointer. */
const nextDeviceOutputSchema = toolOutputSchema.extend({
  total: z.number().int(),
  remaining: z.number().int(),
  with_ai: z.number().int(),
  done: z.boolean(),
  device: deviceSummarySchema.nullable(),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON payload in `content`, the same object as `structuredContent`. */
const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
  // Every payload built in this module is a JSON object; the guard only keeps
  // the MCP contract honest if a future call site returns a scalar.
  structuredContent: (isRecord(value) ? value : { value }) as Record<string, unknown>,
});

const failure = (code: string, message: string, extra?: Record<string, unknown>) => ({
  isError: true,
  content: [
    {
      type: 'text' as const,
      text: JSON.stringify({ error: { code, message, ...(extra ?? {}) } }, null, 2),
    },
  ],
  structuredContent: { error: { code, message, ...(extra ?? {}) } },
});

/** Map service/repository failures onto readable MCP errors. */
function failFromError(error: unknown) {
  if (error instanceof z.ZodError)
    return failure(
      'INVALID_INPUT',
      error.issues.map((issue) => issue.message).join('; ') || 'Check the submitted values.',
    );
  if (error instanceof AppError) return failure(error.code, error.message);
  console.error('[MCP] Tool failed:', (error as Error)?.name, (error as Error)?.message);
  return failure('INTERNAL_ERROR', 'Internal server error. Please try again.');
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
      ? {
          id: device.updatedById ?? null,
          full_name: device.updatedByName,
          phone: device.updatedByPhone ?? null,
        }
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

/** A device row as every list tool returns it. */
type DeviceSummary = ReturnType<typeof deviceSummary>;
type RepairEntryView = ReturnType<typeof repairEntryView>;

/** Date part of an ISO timestamp (`2026-01-01T12:00:00Z` -> `2026-01-01`). */
const dateOnly = (value: unknown) => (typeof value === 'string' ? value.slice(0, 10) : value);

/** Owner cell: name and phone on one line, or whichever is known. */
const ownerCell = (device: DeviceSummary) =>
  [device.owner_name, device.phone].filter(Boolean).join(' · ');

/** Layout-safe columns for every device list; the JSON payload keeps all fields. */
const DEVICE_TABLE_COLUMNS: GfmColumn<DeviceSummary>[] = [
  { key: 'order_number', label: 'Order', align: 'right' },
  { key: 'name', label: 'Device', maxWidth: 60 },
  { key: 'repair_status', label: 'Status' },
  { key: 'owner_name', label: 'Owner', value: ownerCell, maxWidth: 48 },
  { key: 'organization_name', label: 'Organization', maxWidth: 40 },
  { key: 'accepted_at', label: 'Accepted', value: (device) => dateOnly(device.accepted_at) },
];

/** A device list as one GFM table; empty results become a single italic line. */
function devicesMarkdown(devices: DeviceSummary[], empty = 'No devices match this query.') {
  return gfmTableFromObjects(devices, DEVICE_TABLE_COLUMNS) || `_${empty}_`;
}

/** One device as a GFM card: a bold title, a field table and the repair history. */
function deviceMarkdown(device: DeviceSummary, entries: RepairEntryView[] = []) {
  const history = gfmTableFromObjects(entries, [
    { key: 'created_at', label: 'Date', value: (entry) => dateOnly(entry.created_at) },
    { key: 'outcome', label: 'Outcome' },
    { key: 'fixed', label: 'What was fixed', maxWidth: 120 },
    {
      key: 'parts',
      label: 'Parts',
      value: (entry) => entry.parts.map((part) => `${part.name} x${part.quantity}`).join(', '),
    },
    { key: 'actor', label: 'Technician', value: (entry) => entry.actor.full_name },
  ]);
  return gfmDocument(
    `**${gfmInline(device.name)} — order #${gfmInline(device.order_number)}**`,
    gfmTable(
      ['Field', 'Value'],
      [
        ['Status', device.repair_status],
        ['Kind', device.kind],
        ['Serial number', device.serial_number],
        ['Owner', ownerCell(device)],
        ['Organization', device.organization_name],
        ['Accepted by', device.accepted_by_name],
        ['Accepted at', dateOnly(device.accepted_at)],
        ['Accessories', device.accessories.join(', ')],
        ['Issue', device.issue],
        ['Repair note', device.repair_note],
        ['Archived', device.archived_at ? 'yes' : 'no'],
      ],
      ['left', 'left'],
    ),
    entries.length ? `**Repair history**\n\n${history}` : null,
  );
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
        'Ustaxona is a repair-workshop registry. You act on behalf of the signed-in account (see get_my_profile); every write is attributed to that account and audited.',
        'FIRST CALL: run get_app_context once. It returns the device fields, statuses, transitions, behaviour rules and the permissions of the current role.',
        'MUTATING TOOLS - MANDATORY CONFIRMATION. A tool whose description starts with "Mutating" changes stored data. Before you call it you must: (1) state in plain words exactly what will change - which record, which fields, old value -> new value; (2) ask the user to confirm; (3) call the tool only after the user has explicitly agreed in this conversation. Never treat an earlier message, a guess or a template as consent. Never bundle several mutations into one unconfirmed step. If anything is ambiguous, ask a clarifying question instead of writing.',
        'DESTRUCTIVE TOOLS (delete_*) - TWO STEPS. First call with confirm=false: the tool returns a preview of everything that would be removed. Show that preview, obtain confirmation, then call again with confirm=true. Nothing is deleted without the second call, and deletion cannot be undone.',
        'NEW DEVICE INTAKE: ask for every field in one message - device name/model, owner phone, issue description, serial number, owner name, organization and district, accessories, photos. Never invent a value. If the user says a value is unknown, send the empty value the schema allows (issue: "") or omit an optional field; required fields are never dropped.',
        'REPAIR DETAILS: before a device is marked ready or unrepaired, ask what was fixed and which parts were used (name, quantity, price when known) plus a note. When no parts were used send repair_no_parts=true. Without these details the server rejects the call with REPAIR_DETAILS_REQUIRED.',
        'REPEAT REPAIR: when a device that was already returned comes back, add a new visit with record_repair_entry; the previous history is kept.',
        'SEVERAL MATCHES: when more than one device matches a search, show the list and ask the user which one to use. Never pick one yourself.',
        'MARKDOWN: issue descriptions and repair notes are GitHub Flavored Markdown and may contain tables, lists and code. Tool responses include a markdown field with the same data as GFM - show it to the user instead of retyping values.',
        'AI DRAFT: model_ai / description_ai are suggestions only; they become part of the record when an administrator approves them with approve_ai_suggestion.',
      ].join('\n\n'),
    },
  );

  const requireWrite = () =>
    hasWrite
      ? null
      : failure(
          'FORBIDDEN',
          'This action needs the mcp:write scope. Reconnect the MCP connection in ChatGPT and grant write access.',
        );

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
      .describe(`Page size, 1-${DEVICE_LIST_LIMIT_MAX} (default ${DEVICE_LIST_LIMIT_DEFAULT}).`),
    offset: z
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .default(0)
      .describe('Number of records to skip before the page starts.'),
  };
  const querySchema = z
    .string()
    .trim()
    .min(1)
    .max(DEVICE_SEARCH_MAX)
    .describe(
      'Free-text query: device name or model, serial number, customer name or phone, order number or organization.',
    );
  const statusSchema = z
    .enum(EQUIPMENT_STATUSES)
    .describe('Status filter: repairing|ready|unrepaired|returned.');
  const uuidSchema = z.string().uuid().describe('UUID of the record.');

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
    const {
      limit,
      offset,
      query,
      status,
      organization_id,
      created,
      archived,
      only_missing_ai,
      contract_issued,
      sort,
    } = input;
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
    const items = result.items
      .slice(skip, skip + limit)
      .map((device) => deviceSummary(origin, device));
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
      markdown: devicesMarkdown(items),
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
      .describe(
        'What was fixed, in GitHub Flavored Markdown. Mandatory for ready and unrepaired (otherwise REPAIR_DETAILS_REQUIRED).',
      ),
    repair_parts: z
      .array(
        z
          .object({
            name: z.string().trim().min(2).max(80),
            quantity: z.number().int().min(1).max(10_000),
            price: z
              .number()
              .int()
              .min(0)
              .optional()
              .describe("Unit price in so'm; send it when the price is known."),
          })
          .strict(),
      )
      .max(20)
      .optional()
      .describe(
        'Spare parts used in this repair. When none were used, send repair_no_parts=true instead.',
      ),
    repair_no_parts: z
      .boolean()
      .optional()
      .describe('true = no spare parts were used in this repair.'),
    repair_notes: z
      .string()
      .trim()
      .max(2000)
      .optional()
      .describe('Repair note, in GitHub Flavored Markdown.'),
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
      title: 'Application context (domain, statuses, permissions)',
      description:
        'Read-only. Returns the domain reference to read before any other call: the device fields generated from the schema, the status values and transitions, the behaviour rules and the permissions of the signed-in role. Call it once at the start of the conversation. The response carries the reference twice: as JSON and as a `markdown` field written in GitHub Flavored Markdown with layout-safe tables.',
      inputSchema: {},
      outputSchema: appContextOutputSchema,
      annotations: READ,
    },
    async () => {
      const { data, markdown } = buildAppContext(actor);
      return text({ ...data, markdown });
    },
  );

  server.registerTool(
    'get_my_profile',
    {
      title: 'My profile',
      description:
        'Read-only. The account behind this connection: name, phone, role (admin, or worker — the app calls that role "usta") and workspace. Every write of this connection is attributed to this account, and scopes are the OAuth scopes granted to the connection.',
      inputSchema: {},
      outputSchema: profileOutputSchema,
      annotations: READ,
    },
    async () => {
      const profile = {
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
      };
      return text({ ...profile, markdown: gfmKeyValue(profile) });
    },
  );

  // -------------------------------------------------------------- devices
  server.registerTool(
    'list_devices',
    {
      title: 'List devices',
      description:
        'Read-only. Lists devices page by page with optional filters (status, organization, creation date, archive, AI state, contract). Active devices are returned by default; pass archived=true for the archive. The `markdown` field repeats the page as a GitHub Flavored Markdown table (order, device, status, owner, organization, accepted date).',
      inputSchema: {
        ...pagingSchema,
        query: querySchema.optional(),
        status: statusSchema.optional(),
        organization_id: uuidSchema.optional().describe('Filter by organization UUID.'),
        created: z
          .enum(['today', 'yesterday', 'thisMonth'])
          .optional()
          .describe('Filter by creation date.'),
        archived: z
          .boolean()
          .optional()
          .describe('true = archived devices only; default false = active devices.'),
        only_missing_ai: z
          .boolean()
          .default(false)
          .describe('Only devices without an AI suggestion.'),
        contract_issued: z.boolean().optional().describe('Filter by contract issued.'),
        sort: z.enum(['newest', 'oldest']).optional().describe('Sort by acceptance date.'),
      },
      outputSchema: devicePageOutputSchema,
      annotations: READ,
    },
    async (input) => guard(async () => pageDevices(input)),
  );

  server.registerTool(
    'search_devices',
    {
      title: 'Search devices',
      description:
        'Read-only. Searches by anything the user remembers: model or name, serial number, customer name or phone, order number, organization. When several devices match, show the list and ask the user which one to use — never pick one yourself. The `markdown` field repeats the matches as a GitHub Flavored Markdown table.',
      inputSchema: {
        query: querySchema,
        limit: pagingSchema.limit,
        offset: pagingSchema.offset,
        status: statusSchema.optional(),
        archived: z.boolean().optional().describe('true = archived devices only.'),
        only_missing_ai: z
          .boolean()
          .default(false)
          .describe('Only devices without an AI suggestion.'),
        contract_issued: z.boolean().optional().describe('Filter by contract issued.'),
      },
      outputSchema: devicePageOutputSchema,
      annotations: READ,
    },
    async (input) => guard(async () => pageDevices(input)),
  );

  server.registerTool(
    'get_device',
    {
      title: 'Device details',
      description:
        'Read-only. One complete device record: repair history (repair_entries), photos, receipts, contract, AI suggestion and audit trail. A small photo is also returned as an image block. The `markdown` field renders the record as a GitHub Flavored Markdown card (field table plus repair history table).',
      inputSchema: { id: uuidSchema.describe('Device UUID.') },
      outputSchema: deviceRecordOutputSchema,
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
            {
              type: 'text' as const,
              text: JSON.stringify(
                { ...payload, markdown: deviceMarkdown(payload, payload.repair_entries) },
                null,
                2,
              ),
            },
            ...(inline
              ? [{ type: 'image' as const, data: inline.data, mimeType: inline.mime }]
              : []),
          ],
          structuredContent: {
            ...payload,
            markdown: deviceMarkdown(payload, payload.repair_entries),
          },
        };
      }),
  );

  server.registerTool(
    'next_device_ai',
    {
      title: 'Next device without an AI suggestion',
      description:
        'Read-only. Returns the oldest device that has no AI suggestion yet, plus the progress counters. Loop: next_device_ai -> get_device -> update_device_ai -> next_device_ai, until device is null.',
      inputSchema: {},
      outputSchema: nextDeviceOutputSchema,
      annotations: READ,
    },
    async () => guard(async () => text(await nextMissing())),
  );

  server.registerTool(
    'find_device_by_code',
    {
      title: 'Find a device by code (QR or order number)',
      description:
        'Read-only. Resolves a QR code, short id, public token, order number or UUID to a device, archived ones included. Same lookup as the QR scanner in the web app.',
      inputSchema: {
        code: z.string().trim().min(1).max(120).describe('QR code, order number or short id.'),
      },
      outputSchema: deviceRecordOutputSchema,
      annotations: READ,
    },
    async ({ code }) =>
      guard(async () => {
        const device = await svc.findByCode(code);
        if (!device) return failure('NOT_FOUND', 'No device matches this code.');
        return text({ ...deviceSummary(origin, device), archived: !!device.archivedAt });
      }),
  );

  server.registerTool(
    'get_summary',
    {
      title: 'Dashboard summary',
      description:
        'Read-only. Device counts by status (total, in repair, ready, unrepaired, returned), the number accepted this month and the seven-day received/returned trend. The `markdown` field repeats the counters as GitHub Flavored Markdown tables.',
      inputSchema: {},
      outputSchema: summaryOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const summary = await svc.summary();
        return text({
          ...summary,
          markdown: gfmDocument(
            gfmTable(
              ['Metric', 'Devices'],
              [
                ['Total', summary.total],
                ['In repair', summary.repairing],
                ['Ready', summary.ready],
                ['Unrepaired', summary.unrepaired],
                ['Returned', summary.returned],
                ['Accepted this month', summary.thisMonth],
                ['Received, last 7 days', summary.weekReceived],
                ['Returned, last 7 days', summary.weekReturned],
              ],
              ['left', 'right'],
            ),
            gfmTable(
              ['Day', 'Received', 'Returned'],
              summary.daily.map((day) => [day.date, day.received, day.returned]),
              ['left', 'right', 'right'],
            ),
          ),
        });
      }),
  );

  server.registerTool(
    'get_statistics',
    {
      title: 'Administrator statistics',
      description:
        'Read-only, admin only. Device counts grouped by district, status and kind, plus the most frequent device names. The `markdown` field repeats the groups as a GitHub Flavored Markdown table.',
      inputSchema: {
        period: z.enum(STATISTICS_PERIODS).default('all').describe('Time window: all|month|year.'),
        district_id: z
          .string()
          .max(64)
          .optional()
          .describe('District id; "_unassigned" = devices without a district.'),
        page: z.number().int().min(1).max(10_000).default(1).describe('Page of frequent names.'),
      },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async ({ period, district_id, page }) =>
      guard(async () => {
        const range = exportDateRange(period) ?? undefined;
        const districtId =
          district_id === NO_DISTRICT ? null : district_id === undefined ? undefined : district_id;
        const statistics = await svc.getStatistics({ range, districtId, page });
        return text({
          ...statistics,
          period,
          district: district_id ?? null,
          markdown: gfmDocument(
            gfmTable(
              ['District', 'Status', 'Kind', 'Devices'],
              statistics.groups.map((group) => [
                group.districtId,
                group.status,
                group.kind,
                group.count,
              ]),
              ['left', 'left', 'left', 'right'],
            ),
            gfmTable(
              ['Device name', 'Count'],
              statistics.names.items.map((item) => [item.name, item.count]),
              ['left', 'right'],
            ),
          ),
        });
      }),
  );

  server.registerTool(
    'list_recent_activity',
    {
      title: 'Recent activity',
      description:
        'Read-only. Device changes of the last 24 hours: who moved which device to which status, and whether the change came from the web app or from MCP. The `markdown` field repeats the feed as a GitHub Flavored Markdown table.',
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const activity = await svc.listRecentActivity();
        return text({
          activity,
          markdown:
            gfmTableFromObjects(activity, [
              { key: 'createdAt', label: 'When', value: (row) => row.createdAt },
              { key: 'equipmentName', label: 'Device', maxWidth: 50 },
              { key: 'action', label: 'Action' },
              { key: 'fromStatus', label: 'From' },
              { key: 'toStatus', label: 'To' },
              { key: 'actorName', label: 'Who' },
              { key: 'source', label: 'Source' },
            ]) || '_No device changes in the last 24 hours._',
        });
      }),
  );

  server.registerTool(
    'phone_suggestions',
    {
      title: 'Phone suggestions',
      description:
        'Read-only. Previously entered phone numbers that start with the query, in the order of the intake form.',
      inputSchema: {
        query: z
          .string()
          .max(30)
          .default('')
          .describe('Digits typed so far; empty returns the most used.'),
      },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async ({ query }) => guard(async () => text({ phones: await svc.phoneSuggestions(query) })),
  );

  server.registerTool(
    'export_devices',
    {
      title: 'Export devices (paged)',
      description:
        'Read-only. The server side of the Excel export: reads one consistent snapshot page by page with status and date filters. Pass next_cursor to get the next page. The `markdown` field repeats each page as a GitHub Flavored Markdown table.',
      inputSchema: {
        cursor: z
          .string()
          .regex(/^\d{1,18}$/)
          .optional()
          .describe('Cursor returned by the previous page.'),
        status: z
          .enum(['all', ...EQUIPMENT_STATUSES])
          .default('all')
          .describe('Status filter.'),
        range: z.enum(['all', 'month', 'year', 'custom']).default('all').describe('Date window.'),
        from: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Start date, YYYY-MM-DD (required for range=custom).'),
        to: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('End date, YYYY-MM-DD.'),
      },
      outputSchema: exportPageOutputSchema,
      annotations: READ,
    },
    async ({ cursor, status, range, from, to }) =>
      guard(async () => {
        if (range === 'custom') {
          if (!from || !isIsoDate(from))
            return failure('INVALID_DATE', 'Choose the start date of the export (YYYY-MM-DD).');
          if (to && (!isIsoDate(to) || to < from))
            return failure('INVALID_DATE', 'The end date must be on or after the start date.');
        }
        const bounds = exportDateRange(range, from, to);
        const snapshot = new Date().toISOString();
        const page = await svc.exportDevices(cursor ?? null, snapshot, {
          ...(status === 'all' ? {} : { status }),
          ...(bounds ?? {}),
        });
        const items = page.items.map((device) => deviceSummary(origin, device));
        return text({
          snapshot: page.snapshot,
          next_cursor: page.nextCursor,
          items,
          markdown: devicesMarkdown(items, 'No devices in this export window.'),
        });
      }),
  );

  // ------------------------------------------------- organizations & parts
  server.registerTool(
    'list_organizations',
    {
      title: 'Organizations',
      description:
        'Read-only. Organizations that have active devices, with the device count, filtered by name. The `markdown` field repeats the list as a GitHub Flavored Markdown table.',
      inputSchema: { query: z.string().max(160).optional().describe('Name filter.') },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async ({ query }) =>
      guard(async () => {
        const organizations = await svc.listOrganizations(query ?? '');
        return text({
          organizations,
          markdown:
            gfmTableFromObjects(organizations, [
              { key: 'name', label: 'Organization', maxWidth: 60 },
              { key: 'districtId', label: 'District id' },
              { key: 'equipmentCount', label: 'Devices', align: 'right' },
              { key: 'phone', label: 'Phone' },
            ]) || '_No organizations match this query._',
        });
      }),
  );

  server.registerTool(
    'get_organization_directory',
    {
      title: 'District and institution directory',
      description:
        'Read-only. Districts, their institutions and the organization names this workshop has saved before. Pick organization_district_id for a new device from this directory.',
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () => guard(async () => text(await svc.organizationDirectory())),
  );

  server.registerTool(
    'list_spare_parts',
    {
      title: 'Spare parts',
      description:
        "Read-only. The suggestion list with stock and price when known: stockQuantity (null = not tracked) and price (in so'm, null = unknown). The `markdown` field repeats the list as a GitHub Flavored Markdown table.",
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const spareParts = await svc.listSpareParts();
        return text({
          spare_parts: spareParts,
          markdown:
            gfmTableFromObjects(spareParts, [
              { key: 'name', label: 'Part', maxWidth: 60 },
              { key: 'stockQuantity', label: 'Stock', align: 'right' },
              { key: 'price', label: "Price (so'm)", align: 'right' },
              { key: 'usageCount', label: 'Used', align: 'right' },
            ]) || '_No spare parts recorded yet._',
        });
      }),
  );

  server.registerTool(
    'get_device_contract',
    {
      title: 'Device contract',
      description:
        'Read-only. The "contract issued" flag of the district feed and who issued it. contract is null when no contract was recorded.',
      inputSchema: { id: uuidSchema },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async ({ id }) => guard(async () => text({ id, contract: await svc.getDeviceContract(id) })),
  );

  // ------------------------------------------------------------- devices write
  server.registerTool(
    'create_device',
    {
      title: 'Accept a new device (intake)',
      description:
        'Mutating — requires the user\'s explicit confirmation before you call this tool: read the device name, owner phone and fault description back to the user and call it only after they agree. Creates a device with the full intake form. Ask for every field first: missing values come back as a MISSING_FIELDS list (omitting issue altogether is an error — send issue="" when the user says it is unknown). images are the photos the user attached in ChatGPT. The response contains the created record and a markdown confirmation.',
      inputSchema: {
        name: z.string().trim().max(160).optional().describe('Device name or model (required).'),
        phone: z
          .string()
          .trim()
          .max(32)
          .optional()
          .describe('Owner phone number in +998… format (required).'),
        issue: z
          .string()
          .max(2000)
          .optional()
          .describe(
            'Fault description in GitHub Flavored Markdown. Omitting it returns MISSING_FIELDS; send "" when it is unknown.',
          ),
        serial_number: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('Serial number; omit it when unknown.'),
        owner_name: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe('Owner name; omit it when unknown.'),
        organization_name: z
          .string()
          .trim()
          .max(160)
          .optional()
          .describe('Organization name; empty when there is none.'),
        organization_district_id: z
          .string()
          .max(64)
          .nullable()
          .optional()
          .describe(
            'District id from get_organization_directory; null or omitted for no district.',
          ),
        kind: z
          .enum(['phone', 'laptop', 'printer', 'monitor', 'appliance', 'other'])
          .optional()
          .describe('Device kind.'),
        accessories: z
          .array(z.string().trim().min(1).max(80))
          .max(20)
          .optional()
          .describe('Accessories handed in with the device.'),
        breakdown_at: z.iso.datetime({ offset: true }).optional().describe('Fault date, ISO-8601.'),
        images: z
          .array(chatFileSchema)
          .max(5)
          .optional()
          .describe('Photos attached by the user in ChatGPT.'),
      },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
      _meta: chatFilesMeta,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const missing: { field: string; label: string }[] = [];
        if (!input.name?.trim()) missing.push({ field: 'name', label: 'Device name' });
        if (!input.phone?.trim()) missing.push({ field: 'phone', label: 'Owner phone' });
        if (input.issue === undefined)
          missing.push({
            field: 'issue',
            label: 'Fault description (send an empty text when it is unknown)',
          });
        if (missing.length)
          return failure(
            'MISSING_FIELDS',
            `A new device needs these fields: ${missing.map((item) => item.label).join(', ')}. Ask the user for ALL of them in one message; never invent a value.`,
            { missing_fields: missing },
          );
        const photoIds = input.images?.length
          ? await storeChatImages(input.images, 'equipment')
          : [];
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
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          device: summary,
          note: 'The device was accepted. Its order number is also visible in the web app.',
          markdown: gfmNotice('Device accepted', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Owner', ownerCell(summary)],
            ['Status', summary.repair_status],
          ]),
        });
      }),
  );

  const deviceFieldsSchema = {
    name: z
      .string()
      .trim()
      .min(2)
      .max(160)
      .optional()
      .describe('Device name or model, 2-160 characters.'),
    serial_number: z.string().trim().max(120).optional().describe('Serial number.'),
    owner_name: z.string().trim().max(120).optional().describe('Owner name.'),
    phone: z.string().trim().max(32).optional().describe('Owner phone number in +998 format.'),
    organization_name: z.string().trim().max(160).optional().describe('Organization name.'),
    organization_district_id: z
      .string()
      .max(64)
      .nullable()
      .optional()
      .describe('District id from get_organization_directory; null = no district.'),
    issue: z
      .string()
      .max(2000)
      .optional()
      .describe('Fault description, in GitHub Flavored Markdown.'),
    kind: z
      .enum(['phone', 'laptop', 'printer', 'monitor', 'appliance', 'other'])
      .optional()
      .describe('Device kind.'),
    accessories: z
      .array(z.string().trim().min(1).max(80))
      .max(20)
      .optional()
      .describe('Accessories handed in with the device.'),
    breakdown_at: z.iso.datetime({ offset: true }).optional().describe('Fault date, ISO-8601.'),
    photo_ids: z
      .array(uuidSchema)
      .max(10)
      .optional()
      .describe('Complete ordered list of device photo ids (replaces the gallery).'),
    receipt_ids: z
      .array(uuidSchema)
      .max(10)
      .optional()
      .describe('Complete ordered list of handover photo ids (replaces the receipts).'),
  };

  server.registerTool(
    'update_device',
    {
      title: 'Edit a device',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: state which fields change, from which value to which value, and call it only after the user agrees. Updates device fields (name, serial number, owner, phone, organization, description, kind, accessories, photos). With version the update is checked against the current record; without it the current version is used. Changing the status to ready or unrepaired does not belong here — use set_device_status with the repair details.",
      inputSchema: {
        id: uuidSchema,
        version: z.number().int().min(1).optional().describe('Version returned by get_device.'),
        ...deviceFieldsSchema,
        repair_note: z
          .string()
          .max(2000)
          .optional()
          .describe(
            'Repair note in GitHub Flavored Markdown, to update the note without a status change.',
          ),
      },
      outputSchema: deviceOutputSchema,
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
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          device: summary,
          markdown: gfmNotice('Device updated', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Version', summary.version],
          ]),
        });
      }),
  );

  server.registerTool(
    'set_device_status',
    {
      title: 'Change the device status',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: name the device and the target status and call it only after the user agrees. Changes the status. For ready and unrepaired the repair answers are mandatory: repair_fixed (what was fixed), repair_parts (name, quantity, price) or repair_no_parts=true, plus repair_notes. A call without them is rejected with REPAIR_DETAILS_REQUIRED.",
      inputSchema: {
        id: uuidSchema,
        status: z
          .enum(EQUIPMENT_STATUSES)
          .describe('Target status: repairing|ready|unrepaired|returned.'),
        ...repairInputSchema,
      },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.changeStatus(input.id, input.status, toRepairDetails(input));
        const summary = deviceSummary(origin, result.equipment);
        return text({
          ok: true,
          device: summary,
          ...('entry' in result
            ? { repair_entry: repairEntryView(result.entry), stock: result.consumption }
            : {}),
          markdown: gfmNotice('Status changed', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Status', summary.repair_status],
          ]),
        });
      }),
  );

  server.registerTool(
    'record_repair_entry',
    {
      title: 'Add a repair entry (repeat repair)',
      description:
        'Mutating — requires the user\'s explicit confirmation before you call this tool: summarize the visit you are about to record and call it only after the user agrees. Appends one repair visit; the previous history is kept. A device that was already handed back is reopened with outcome=in_progress, which moves it back to "in repair". outcome repaired or unrepaired also closes the status.',
      inputSchema: {
        id: uuidSchema,
        outcome: z
          .enum(['in_progress', 'repaired', 'unrepaired'])
          .default('in_progress')
          .describe(
            'in_progress = repair started or reopened; repaired = fixed; unrepaired = could not be fixed.',
          ),
        ...repairInputSchema,
      },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async (input) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.recordRepair(input.id, toRepairDetails(input), input.outcome);
        const summary = deviceSummary(origin, result.equipment);
        return text({
          ok: true,
          repair_entry: repairEntryView(result.entry),
          stock: result.consumption,
          device: summary,
          note: result.consumption.some((item) => item.tracked && item.after === 0)
            ? 'Attention: the stock of at least one part is now 0.'
            : undefined,
          markdown: gfmNotice('Repair entry recorded', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Outcome', input.outcome],
            ['Status', summary.repair_status],
          ]),
        });
      }),
  );

  server.registerTool(
    'attach_device_images',
    {
      title: 'Attach photos to a device',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: say which device receives how many photos and call it only after the user agrees. Downloads one or more photos attached in ChatGPT and attaches them to the device as equipment photos or as handover proof (receipt). 5 MB per file, JPEG/PNG/WebP; the existing gallery is kept.",
      inputSchema: {
        id: uuidSchema,
        kind: z
          .enum(['equipment', 'receipt'])
          .default('equipment')
          .describe('equipment = device photo; receipt = handover proof.'),
        images: z
          .array(chatFileSchema)
          .min(1)
          .max(5)
          .describe('Photos attached by the user in ChatGPT.'),
      },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
      _meta: chatFilesMeta,
    },
    async ({ id, kind, images }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const uploadIds = await storeChatImages(images, kind);
        const device = await svc.attachImages(id, kind, uploadIds);
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          uploaded_ids: uploadIds,
          device: summary,
          photos: (device.photos ?? []).map((photo) => ({
            id: photo.id,
            url: imageUrl(origin, photo),
          })),
          receipts: (device.receipts ?? []).map((receipt) => ({
            id: receipt.id,
            url: imageUrl(origin, receipt),
          })),
          markdown: gfmNotice('Photos attached', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Kind', kind],
            ['Attached', uploadIds.length],
          ]),
        });
      }),
  );

  server.registerTool(
    'archive_device',
    {
      title: 'Archive a device',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: name the device and call it only after the user agrees. Archives the device — nothing is deleted: the QR code and the history stay, the device only leaves the regular list.",
      inputSchema: { id: uuidSchema.describe('Device UUID.') },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.archiveDevice(id, true);
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          device: summary,
          markdown: gfmNotice('Device archived', [
            ['Order', summary.order_number],
            ['Device', summary.name],
          ]),
        });
      }),
  );

  server.registerTool(
    'unarchive_device',
    {
      title: 'Unarchive a device',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: name the device and call it only after the user agrees. Returns an archived device to the active list.",
      inputSchema: { id: uuidSchema.describe('Device UUID.') },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.archiveDevice(id, false);
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          device: summary,
          markdown: gfmNotice('Device unarchived', [
            ['Order', summary.order_number],
            ['Device', summary.name],
          ]),
        });
      }),
  );

  server.registerTool(
    'delete_device',
    {
      title: 'Delete a device (two-step confirmation)',
      description:
        "Destructive and irreversible — requires the user's explicit confirmation, enforced in two steps. First call with confirm=false: the tool returns a preview of the affected records (device, photos, history) and deletes nothing. Show that preview and wait for the user to confirm. Then call again with confirm=true to delete.",
      inputSchema: {
        id: uuidSchema.describe('Device UUID.'),
        confirm: z
          .boolean()
          .default(false)
          .describe('false = preview only; true = delete for real.'),
      },
      outputSchema: toolOutputSchema,
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.getDevice(id, true);
        if (!confirm) {
          const summary = deviceSummary(origin, device);
          const photos = (device.photos?.length ?? 0) + (device.receipts?.length ?? 0);
          return text({
            confirmation_required: true,
            affected: { device: summary, photos_deleted: photos, history_deleted: true },
            message:
              'Nothing has been deleted. This preview shows what a call with confirm=true removes permanently.',
            markdown: gfmNotice('Deletion preview — nothing has been deleted yet', [
              ['Order', summary.order_number],
              ['Device', summary.name],
              ['Owner', ownerCell(summary)],
              ['Photos deleted', photos],
              ['History deleted', 'yes'],
            ]),
          });
        }
        await svc.deleteDevice(id);
        return text({
          ok: true,
          deleted: true,
          id,
          markdown: gfmNotice('Device deleted', [
            ['Id', id],
            ['Deleted', 'yes'],
          ]),
        });
      }),
  );

  // ------------------------------------------------------------------- AI
  server.registerTool(
    'update_device_ai',
    {
      title: 'Save the AI suggestion (draft)',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: read the model and description you are about to save back to the user and call it only after they agree. Writes model_ai (recognized model) and description_ai (description) as a draft; the draft becomes part of the record only when an administrator approves it. The response also names the next device that is still waiting for an AI suggestion.",
      inputSchema: {
        id: uuidSchema,
        model_ai: aiModelSchema
          .nullish()
          .describe(`Model name (at most ${AI_MODEL_MAX} characters).`),
        description_ai: aiDescriptionSchema
          .nullish()
          .describe(
            `Description in GitHub Flavored Markdown (at most ${AI_DESCRIPTION_MAX} characters).`,
          ),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ id, model_ai, description_ai }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = aiDraftSchema.safeParse({ model_ai, description_ai });
        if (!parsed.success)
          return failure(
            'INVALID_INPUT',
            parsed.error.issues.map((issue) => issue.message).join('; '),
          );
        const saved = await svc.updateAiDraft(id, normalizeAiDraft(parsed.data));
        if (!saved) return failure('NOT_FOUND', 'Device not found, or it is archived.');
        const next = await nextMissing();
        return text({
          ok: true,
          id: saved.id,
          model_ai: saved.modelAi,
          description_ai: saved.descriptionAi,
          ai_status: saved.aiStatus,
          ai_updated_at: saved.aiUpdatedAt,
          note: 'The draft was saved; it is copied into the record when an administrator approves it in the web app.',
          upstream: { total: next.total, remaining: next.remaining, with_ai: next.with_ai },
          next_device: next.device,
          markdown: gfmNotice('AI draft saved', [
            ['Id', saved.id],
            ['Model', saved.modelAi],
            ['Description', saved.descriptionAi],
            ['Status', saved.aiStatus],
          ]),
        });
      }),
  );

  server.registerTool(
    'approve_ai_suggestion',
    {
      title: 'Approve the AI suggestion (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: show the draft that will be applied and call it only after the user agrees. Copies model_ai into the device name and description_ai into issue while issue is still empty; an existing customer description is never overwritten.",
      inputSchema: { id: uuidSchema.describe('Device UUID.') },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const result = await svc.approveAi(id);
        const summary = deviceSummary(origin, result.equipment);
        return text({
          ok: true,
          applied: result.applied,
          device: summary,
          markdown: gfmNotice('AI suggestion approved', [
            ['Order', summary.order_number],
            ['Device', summary.name],
            ['Applied', result.applied],
          ]),
        });
      }),
  );

  server.registerTool(
    'reject_ai_suggestion',
    {
      title: 'Reject the AI suggestion (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: name the draft that will be discarded and call it only after the user agrees. Rejects the AI draft; the record itself is not changed.",
      inputSchema: { id: uuidSchema.describe('Device UUID.') },
      outputSchema: deviceOutputSchema,
      annotations: WRITE,
    },
    async ({ id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const device = await svc.rejectAi(id);
        const summary = deviceSummary(origin, device);
        return text({
          ok: true,
          device: summary,
          markdown: gfmNotice('AI suggestion rejected', [
            ['Order', summary.order_number],
            ['Device', summary.name],
          ]),
        });
      }),
  );

  // ------------------------------------------------------- organizations/parts write
  server.registerTool(
    'update_organization',
    {
      title: 'Edit an organization',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: state the new name and district and call it only after the user agrees. Renames the organization and/or moves it to another district; its devices stay in the organization. Omit district_id to keep the current district, pass null for no district.",
      inputSchema: {
        id: uuidSchema.describe('Organization UUID.'),
        name: z.string().trim().min(1).max(160).describe('New organization name.'),
        district_id: z
          .string()
          .max(64)
          .nullable()
          .optional()
          .describe('District id from get_organization_directory; null = no district.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ id, name, district_id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const organization = await svc.updateOrganization(id, { name, districtId: district_id });
        return text({
          ok: true,
          organization,
          markdown: gfmNotice('Organization updated', [
            ['Name', organization.name],
            ['District', organization.districtId],
          ]),
        });
      }),
  );

  server.registerTool(
    'remember_spare_parts',
    {
      title: 'Remember spare parts',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: list the part names you are about to add and call it only after the user agrees. Adds part names to the suggestion list; their usage counter grows exactly as it does in the web app.",
      inputSchema: {
        names: z
          .array(z.string().trim().min(2).max(80))
          .min(1)
          .max(20)
          .describe('Part names to remember, 1 to 20 entries.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ names }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const spareParts = await svc.rememberSpareParts(names);
        return text({
          ok: true,
          spare_parts: spareParts,
          markdown: gfmNotice(
            'Spare parts remembered',
            names.map((name) => ['Part', name]),
          ),
        });
      }),
  );

  server.registerTool(
    'update_spare_part',
    {
      title: 'Spare part: stock and price (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: state the new stock and/or price and call it only after the user agrees. Sets stock_quantity (null = stock is not tracked) and price (in so'm). Stock is decreased automatically when the part is used in a repair entry.",
      inputSchema: {
        id: uuidSchema.describe('Spare part UUID.'),
        name: z.string().trim().min(2).max(80).optional().describe('New part name.'),
        stock_quantity: z
          .number()
          .int()
          .min(0)
          .nullable()
          .optional()
          .describe('Tracked stock; null = not tracked.'),
        price: z
          .number()
          .int()
          .min(0)
          .nullable()
          .optional()
          .describe("Unit price in so'm; null = unknown."),
      },
      outputSchema: okOutputSchema,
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
        return text({
          ok: true,
          spare_part: part,
          markdown: gfmNotice('Spare part updated', [
            ['Name', part.name],
            ['Stock', part.stockQuantity],
            ['Price', part.price],
          ]),
        });
      }),
  );

  server.registerTool(
    'delete_spare_part',
    {
      title: 'Delete a spare part (admin, two-step confirmation)',
      description:
        "Destructive, admin only — requires the user's explicit confirmation, enforced in two steps. First call with confirm=false to preview the part, then call again with confirm=true to delete it. Repair entries that already used the part are not changed.",
      inputSchema: {
        id: uuidSchema.describe('Spare part UUID.'),
        confirm: z
          .boolean()
          .default(false)
          .describe('false = preview only; true = delete for real.'),
      },
      outputSchema: toolOutputSchema,
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parts = await svc.listSpareParts();
        const part = parts.find((item) => item.id === id);
        if (!part) return failure('NOT_FOUND', 'Spare part not found.');
        if (!confirm)
          return text({
            confirmation_required: true,
            affected: { spare_part: part },
            message:
              'Nothing has been deleted. This preview shows what a call with confirm=true removes permanently.',
            markdown: gfmNotice('Deletion preview — nothing has been deleted yet', [
              ['Part', part.name],
              ['Stock', part.stockQuantity],
              ['Price', part.price],
            ]),
          });
        await svc.deleteSparePart(id);
        return text({
          ok: true,
          deleted: true,
          id,
          markdown: gfmNotice('Spare part deleted', [
            ['Id', id],
            ['Deleted', 'yes'],
          ]),
        });
      }),
  );

  // --------------------------------------------------------------- workers (admin)
  server.registerTool(
    'list_workers',
    {
      title: 'Staff accounts (admin)',
      description:
        'Read-only, admin only. Staff accounts of the workshop: role (admin or worker), active state and phone. The `markdown` field repeats the list as a GitHub Flavored Markdown table.',
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const workers = await svc.listWorkers();
        return text({
          workers,
          markdown:
            gfmTableFromObjects(workers, [
              { key: 'fullName', label: 'Name', maxWidth: 50 },
              { key: 'phone', label: 'Phone' },
              { key: 'role', label: 'Role', value: (worker) => roleLabel(worker.role) },
              { key: 'active', label: 'Active' },
            ]) || '_No staff accounts yet._',
        });
      }),
  );

  server.registerTool(
    'create_worker',
    {
      title: 'Create a staff account (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: repeat the name, phone and role and call it only after the user agrees. Creates a staff account. The phone is in +998 format and the role is admin or worker; the password is the value the user supplied and is never returned.",
      inputSchema: {
        full_name: z.string().trim().min(2).max(120).describe('Full name.'),
        phone: z.string().trim().max(32).describe('Phone number in +998 format.'),
        password: z.string().min(6).max(128).describe('Password, at least 6 characters.'),
        role: z
          .enum(['admin', 'worker'])
          .default('worker')
          .describe('worker = technician ("usta").'),
      },
      outputSchema: okOutputSchema,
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
        return text({
          ok: true,
          worker,
          markdown: gfmNotice('Staff account created', [
            ['Name', worker.fullName],
            ['Phone', worker.phone],
            ['Role', roleLabel(worker.role)],
          ]),
        });
      }),
  );

  server.registerTool(
    'set_worker_active',
    {
      title: 'Enable or disable a staff account (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: name the staff member and the new state and call it only after the user agrees. With active=false the account loses access at once, on the web and over MCP: its sessions and MCP tokens are revoked.",
      inputSchema: {
        id: uuidSchema.describe('Staff account UUID.'),
        active: z.boolean().describe('true = the account can sign in; false = access is revoked.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ id, active }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        await svc.setWorkerActive(id, active);
        return text({
          ok: true,
          id,
          active,
          markdown: gfmNotice('Staff account state changed', [
            ['Id', id],
            ['Active', active],
          ]),
        });
      }),
  );

  server.registerTool(
    'reset_worker_password',
    {
      title: 'Reset a staff password (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: name the staff member and call it only after the user agrees. Sets a new password for a worker account; the web sessions and MCP tokens of that account are revoked immediately.",
      inputSchema: {
        id: uuidSchema.describe('Staff account UUID.'),
        new_password: z.string().min(6).max(128).describe('New password, at least 6 characters.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ id, new_password }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = workerPasswordSchema.parse({ password: new_password });
        await svc.resetWorkerPassword(id, await hashPassword(parsed.password));
        return text({
          ok: true,
          id,
          markdown: gfmNotice('Password reset', [
            ['Id', id],
            ['Sessions and MCP tokens', 'revoked'],
          ]),
        });
      }),
  );

  server.registerTool(
    'delete_worker',
    {
      title: 'Delete a staff account (admin, two-step confirmation)',
      description:
        "Destructive, admin only — requires the user's explicit confirmation, enforced in two steps. First call with confirm=false to preview the account, then call again with confirm=true to delete it. The account loses web and MCP access at once; the records it left stay in the history under its name.",
      inputSchema: {
        id: uuidSchema.describe('Staff account UUID.'),
        confirm: z
          .boolean()
          .default(false)
          .describe('false = preview only; true = delete for real.'),
      },
      outputSchema: toolOutputSchema,
      annotations: DESTRUCTIVE,
    },
    async ({ id, confirm }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const workers = await svc.listWorkers();
        const worker = workers.find((item) => item.id === id);
        if (!worker) return failure('NOT_FOUND', 'Staff account not found.');
        if (!confirm)
          return text({
            confirmation_required: true,
            affected: { worker: { ...worker, role_label: roleLabel(worker.role) } },
            message:
              'Nothing has been deleted. This preview shows what a call with confirm=true removes permanently.',
            markdown: gfmNotice('Deletion preview — nothing has been deleted yet', [
              ['Name', worker.fullName],
              ['Phone', worker.phone],
              ['Role', roleLabel(worker.role)],
              ['Access', 'web and MCP access will be closed'],
            ]),
          });
        await svc.deleteWorker(id);
        return text({
          ok: true,
          deleted: true,
          id,
          markdown: gfmNotice('Staff account deleted', [
            ['Id', id],
            ['Deleted', 'yes'],
          ]),
        });
      }),
  );

  // --------------------------------------------------------------- settings
  server.registerTool(
    'get_workspace_settings',
    {
      title: 'Workshop settings',
      description:
        'Read-only, admin only. Workshop name and city, handover-photo requirement, voice assistant and QR page settings. The `markdown` field repeats the settings as a GitHub Flavored Markdown table.',
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const settings = await svc.getWorkspaceSettings();
        return text({
          ...settings,
          markdown: gfmKeyValue(settings as unknown as Record<string, unknown>),
        });
      }),
  );

  server.registerTool(
    'update_workspace_settings',
    {
      title: 'Update the workshop settings (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: list the settings that will change, with their new values, and call it only after the user agrees. Updates the workshop name, city, handover-photo requirement, voice assistant, logo and QR page appearance — the same fields as the Settings page of the web app.",
      inputSchema: {
        name: z.string().trim().min(2).max(120).describe('Workshop name.'),
        city: z.string().trim().min(2).max(80).describe('City.'),
        require_handover_photo: z
          .boolean()
          .describe('true = handing a device back requires a handover photo.'),
        voice_assistant_enabled: z
          .boolean()
          .optional()
          .describe('true = the voice assistant is offered.'),
        logo_id: uuidSchema
          .nullable()
          .optional()
          .describe('Upload id of the logo; null = no logo.'),
        qr_settings: z
          .object({
            showPhoto: z.boolean().describe('Show the device photo on the QR page.'),
            showTimeline: z.boolean().describe('Show the repair timeline on the QR page.'),
            showAcceptedBy: z.boolean().describe('Show who accepted the device on the QR page.'),
            theme: z.enum(['clinical', 'minimal']).describe('QR page theme.'),
          })
          .strict()
          .optional()
          .describe('Appearance of the public QR status page.'),
      },
      outputSchema: okOutputSchema,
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
        const workspace = await svc.updateWorkspaceSettings(parsed);
        return text({
          ok: true,
          workspace,
          markdown: gfmNotice('Workshop settings updated', [
            ['Name', workspace.name],
            ['City', workspace.city],
            ['Handover photo required', workspace.requireHandoverPhoto],
          ]),
        });
      }),
  );

  // --------------------------------------------------------------- profile
  server.registerTool(
    'update_my_profile',
    {
      title: 'Update my profile',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: repeat the new name, phone and avatar and call it only after the user agrees. Updates the profile of the signed-in account only — there is no id argument, so another account can never be edited.",
      inputSchema: {
        full_name: z.string().trim().min(2).max(120).describe('New full name.'),
        phone: z.string().trim().max(32).describe('New phone number in +998 format.'),
        avatar_id: uuidSchema
          .nullable()
          .optional()
          .describe('Upload id of the avatar; null = no avatar.'),
      },
      outputSchema: okOutputSchema,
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
        const user = await svc.updateMyProfile(parsed);
        return text({
          ok: true,
          user,
          markdown: gfmNotice('Profile updated', [
            ['Name', user.fullName],
            ['Phone', user.phone],
          ]),
        });
      }),
  );

  server.registerTool(
    'change_my_password',
    {
      title: 'Change my password',
      description:
        "Mutating — requires the user's explicit confirmation before you call this tool: confirm that the user really wants a new password and call it only after they agree. Changes the password of the signed-in account after verifying the current one. Every MCP token of the account is revoked afterwards, so the connection in ChatGPT has to be established again.",
      inputSchema: {
        current_password: z.string().min(1).max(128).describe('Current password.'),
        new_password: z.string().min(6).max(128).describe('New password, at least 6 characters.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ current_password, new_password }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const parsed = passwordChangeSchema.parse({
          currentPassword: current_password,
          newPassword: new_password,
        });
        const credential = await repo.userByPhone(actor.phone);
        const valid = credential
          ? await verifyPassword(parsed.currentPassword, credential.passwordHash)
          : await verifyPassword(parsed.currentPassword, DUMMY_PASSWORD_HASH);
        if (!credential || !valid || credential.id !== actor.id)
          return failure('INVALID_PASSWORD', 'The current password is not correct.');
        await svc.changeMyPassword(await hashPassword(parsed.newPassword));
        return text({
          ok: true,
          note: 'The password changed. Every MCP token of this account was revoked — reconnect the connector in ChatGPT.',
          markdown:
            '**Password changed.** Every MCP token of this account was revoked; reconnect MCP in ChatGPT to continue.',
        });
      }),
  );

  server.registerTool(
    'disconnect_mcp',
    {
      title: 'Disconnect the MCP connection',
      description:
        "Destructive — requires the user's explicit confirmation before you call this tool: state that this connection will stop working and call it only after the user agrees. Immediately revokes the tokens of this ChatGPT connection, or of every MCP connection of the account when all_clients=true. A new connection is needed afterwards.",
      inputSchema: {
        all_clients: z
          .boolean()
          .default(false)
          .describe('true = revoke every MCP token of the account; false = only this connection.'),
      },
      outputSchema: toolOutputSchema,
      annotations: DESTRUCTIVE,
    },
    async ({ all_clients }) =>
      guard(async () => {
        await svc.disconnectMcp(all_clients ? null : clientId);
        return text({
          ok: true,
          note: 'The tokens were revoked. Reconnect MCP in ChatGPT to continue.',
          markdown:
            '**MCP connection disconnected.** The tokens were revoked; reconnect MCP in ChatGPT to continue.',
        });
      }),
  );

  // --------------------------------------------------------------- contract & topics (admin)
  server.registerTool(
    'set_device_contract',
    {
      title: 'Set the contract flag (admin)',
      description:
        'Mutating, admin only — requires the user\'s explicit confirmation before you call this tool: name the device and the contract state and call it only after the user agrees. Sets the district-feed contract flag: issued=true marks "contract issued" (the date comes from the server), note is the comment, and correct=true re-issues an existing contract with a new date.',
      inputSchema: {
        id: uuidSchema.describe('Device UUID.'),
        issued: z.boolean().describe('true = contract issued; false = flag cleared.'),
        note: z.string().trim().max(2000).optional().describe('Comment, GitHub Flavored Markdown.'),
        correct: z
          .literal(true)
          .optional()
          .describe('Re-issue an existing contract with a new date.'),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ id, issued, note, correct }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        const contract = await svc.setDeviceContract(id, { issued, note, correct });
        return text({
          ok: true,
          contract,
          markdown: gfmNotice('Contract flag updated', [
            ['Device', id],
            ['Issued', issued],
            ['Note', note],
          ]),
        });
      }),
  );

  const topicDistrictSchema = z
    .string()
    .max(64)
    .describe(`District id, or "${TOPICS_UNASSIGNED}" for devices without a district.`);

  server.registerTool(
    'list_topic_districts',
    {
      title: 'District feed: districts (admin)',
      description:
        'Read-only, admin only. Districts of the district feed with their organization, device, active and unread counts. The `markdown` field repeats the list as a GitHub Flavored Markdown table.',
      inputSchema: {},
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async () =>
      guard(async () => {
        const districts = await svc.topicDistricts();
        return text({
          districts,
          markdown:
            gfmTableFromObjects(districts, [
              { key: 'name', label: 'District', maxWidth: 50 },
              { key: 'organizationCount', label: 'Organizations', align: 'right' },
              { key: 'equipmentCount', label: 'Devices', align: 'right' },
              { key: 'activeCount', label: 'Active', align: 'right' },
              { key: 'unreadCount', label: 'Unread', align: 'right' },
            ]) || '_No districts._',
        });
      }),
  );

  server.registerTool(
    'list_topic_organizations',
    {
      title: 'District feed: organizations (admin)',
      description:
        'Read-only, admin only. Organizations of one district of the district feed, paged and searchable. The `markdown` field repeats the page as a GitHub Flavored Markdown table.',
      inputSchema: {
        district_id: topicDistrictSchema,
        page: z.number().int().min(1).max(10_000).default(1).describe('Page number.'),
        query: z.string().trim().max(160).default('').describe('Name filter.'),
      },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async ({ district_id, page, query }) =>
      guard(async () => {
        const organizations = await svc.topicOrganizations(
          district_id === TOPICS_UNASSIGNED ? null : district_id,
          page,
          query,
        );
        return text({
          organizations,
          markdown:
            gfmTableFromObjects(organizations.items, [
              { key: 'name', label: 'Organization', maxWidth: 60 },
              { key: 'equipmentCount', label: 'Devices', align: 'right' },
              { key: 'unreadCount', label: 'Unread', align: 'right' },
            ]) || '_No organizations in this district._',
        });
      }),
  );

  server.registerTool(
    'list_topic_messages',
    {
      title: 'District feed: messages (admin)',
      description:
        'Read-only, admin only. The device feed of a district or organization scope with status and contract filters and a text search. organization_id accepts an organization UUID, "_all" (every organization) or "_no_org" (no organization). The `markdown` field repeats the messages as a GitHub Flavored Markdown table.',
      inputSchema: {
        district_id: topicDistrictSchema,
        organization_id: z
          .string()
          .max(80)
          .describe(
            `Organization UUID, "${TOPICS_ALL_ORGANIZATIONS}" or "${TOPICS_NO_ORGANIZATION}".`,
          ),
        before: z
          .string()
          .regex(/^\d{1,16}$/)
          .optional()
          .describe('Keyset cursor: the last order number of the previous page.'),
        query: z.string().trim().max(160).default('').describe('Text search.'),
        status: z.enum(EQUIPMENT_STATUSES).optional().describe('Status filter.'),
        contract: z.enum(['issued', 'pending']).optional().describe('Contract filter.'),
        limit: z.number().int().min(1).max(50).default(20).describe('Page size, 1-50.'),
      },
      outputSchema: toolOutputSchema,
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
        const messages = await svc.topicMessages({
          scope,
          before,
          search: query,
          status,
          contract,
          limit,
        });
        return text({
          messages,
          markdown:
            gfmTableFromObjects(messages.items, [
              { key: 'orderNumber', label: 'Order', align: 'right' },
              { key: 'name', label: 'Device', maxWidth: 50 },
              { key: 'status', label: 'Status' },
              { key: 'organizationName', label: 'Organization', maxWidth: 40 },
              {
                key: 'contract',
                label: 'Contract',
                value: (message) => (message.contract ? 'issued' : 'pending'),
              },
              { key: 'unread', label: 'Unread' },
            ]) || '_No messages in this scope._',
        });
      }),
  );

  server.registerTool(
    'mark_topic_read',
    {
      title: 'Mark district-feed items as read (admin)',
      description:
        "Mutating, admin only — requires the user's explicit confirmation before you call this tool: say which feed items will be marked as read and call it only after the user agrees. Marks one device as read (device_id with version) or a whole district and organization scope.",
      inputSchema: {
        device_id: uuidSchema.optional().describe('Device UUID for a single item.'),
        version: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('Device version returned by get_device.'),
        district_id: topicDistrictSchema.optional().describe('District of the scope.'),
        organization_id: z
          .string()
          .max(80)
          .optional()
          .describe(`Organization UUID or "${TOPICS_NO_ORGANIZATION}" of the scope.`),
      },
      outputSchema: okOutputSchema,
      annotations: WRITE,
    },
    async ({ device_id, version, district_id, organization_id }) =>
      guard(async () => {
        const writeError = requireWrite();
        if (writeError) return writeError;
        if (device_id) {
          await svc.markTopicRead(device_id, version ?? 1);
          return text({
            ok: true,
            device_id,
            markdown: gfmNotice('Marked as read', [
              ['Device', device_id],
              ['Version', version ?? 1],
            ]),
          });
        }
        if (!district_id || !organization_id)
          return failure(
            'INVALID_INPUT',
            'Send either device_id (one item) or district_id with organization_id (a whole scope).',
          );
        const through = new Date().toISOString();
        const marked = await svc.markTopicScopeRead(
          {
            districtId: district_id === TOPICS_UNASSIGNED ? null : district_id,
            organizationId: organization_id === TOPICS_NO_ORGANIZATION ? null : organization_id,
          },
          through,
        );
        return text({
          ok: true,
          marked,
          through,
          markdown: gfmNotice('Scope marked as read', [
            ['Items', marked],
            ['Through', through],
          ]),
        });
      }),
  );

  // --------------------------------------------------------------- audit (admin)
  server.registerTool(
    'list_audit_log',
    {
      title: 'Audit log (admin)',
      description:
        'Read-only, admin only. Who did what and when: action, entity, previous and next values, source (web or mcp) and the MCP client. Filters: entity_type, entity_id, actor_id, source, action. The `markdown` field repeats the page as a GitHub Flavored Markdown table.',
      inputSchema: {
        page: z.number().int().min(1).max(10_000).default(1).describe('Page number.'),
        limit: z.number().int().min(1).max(100).default(20).describe('Page size, 1-100.'),
        entity_type: z.string().max(60).optional().describe('Entity type filter, e.g. equipment.'),
        entity_id: z.string().max(80).optional().describe('Entity id filter.'),
        actor_id: uuidSchema.optional().describe('Actor account UUID.'),
        source: z.enum(['web', 'mcp']).optional().describe('Where the change came from.'),
        action: z.string().max(80).optional().describe('Action filter, e.g. equipment.created.'),
      },
      outputSchema: toolOutputSchema,
      annotations: READ,
    },
    async (input) =>
      guard(async () => {
        const audit = await svc.listAudit({
          page: input.page,
          limit: input.limit,
          entityType: input.entity_type,
          entityId: input.entity_id,
          actorId: input.actor_id,
          source: input.source,
          action: input.action,
        });
        return text({
          ...audit,
          markdown:
            gfmTableFromObjects(audit.items, [
              { key: 'createdAt', label: 'When', value: (entry) => entry.createdAt },
              { key: 'actorName', label: 'Who', maxWidth: 40 },
              { key: 'action', label: 'Action', maxWidth: 50 },
              { key: 'entityType', label: 'Entity' },
              { key: 'source', label: 'Source' },
              { key: 'clientName', label: 'Client', maxWidth: 30 },
            ]) || '_No audit entries match these filters._',
        });
      }),
  );

  // --------------------------------------------------------------- resources
  server.registerResource(
    'app-context',
    'usta://app-context',
    {
      title: 'Ustaxona application context',
      description:
        'Domain reference for the signed-in role: statuses, device fields, transitions, rules and permissions, as GitHub Flavored Markdown with layout-safe tables.',
      mimeType: 'text/markdown',
    },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: 'text/markdown', text: buildAppContext(actor).markdown },
      ],
    }),
  );

  server.registerResource(
    'device',
    new ResourceTemplate('usta://device/{id}', { list: undefined }),
    {
      title: 'Device record',
      description: 'One device record as JSON, repair history included.',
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
                {
                  ...deviceSummary(origin, device),
                  repair_entries: (device.repairEntries ?? []).map(repairEntryView),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (error) {
        const message = error instanceof AppError ? error.message : 'Device not found.';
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
