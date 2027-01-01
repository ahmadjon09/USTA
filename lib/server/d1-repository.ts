import 'server-only';
import type { Repository } from './repository';
import type { D1Database, D1PreparedStatement } from './env';
import type {
  AuditEntry,
  AuditEntryInput,
  AuditMeta,
  AuditQuery,
  Equipment,
  EquipmentImage,
  EquipmentReference,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentStatus,
  ExportFilter,
  ListQuery,
  InstitutionReference,
  EquipmentAiApproveResult,
  Organization,
  OrganizationChoice,
  OrganizationDirectory,
  OrganizationUpdate,
  PublicEquipment,
  RepairEntry,
  RepairEntryInput,
  RepairLog,
  RepairPartUse,
  ServiceDistrict,
  SparePart,
  SparePartConsumption,
  Summary,
  Upload,
  User,
  UserCredential,
  Workspace,
} from '@/lib/types';
import { DEFAULT_QR_PAGE_SETTINGS } from '@/lib/types';
import {
  emptyToNull,
  type AiStatus,
  type EquipmentAiAction,
  type EquipmentAiDraft,
  type EquipmentAiSnapshot,
} from '@/lib/ai-fields';
import { AI_SOURCE_MAX, AI_SOURCE_MCP, AI_SOURCE_WEB } from '@/lib/ai-fields';
import { AppError, assert } from './errors';
import { fallbackOwnerName, fallbackSerialNumber, inferKind, repairStageDates } from '@/lib/utils';
import { randomId, shortId } from './ids';
import { ACTIVITY_WINDOW_MS, creationDateRange } from '@/lib/date-range';
import { normalizeAccessoryList } from '@/lib/accessories';
import { MAX_SPARE_PARTS, newSpareParts } from '@/lib/spare-parts';
import { normalizeSearch } from '@/lib/search-normalize';
import { normalizeOrganizationName, organizationLookupKey } from '@/lib/organization-directory';
import { assertOrganizationName, updatedOrganization } from './equipment-organization';
import {
  STATISTICS_NAME_PAGE_SIZE,
  type EquipmentStatistics,
  type EquipmentStatisticsGroup,
  type StatisticsFilter,
} from '@/lib/admin-metrics';
import {
  TOPIC_GROUP_PAGE_SIZE,
  TOPICS_NO_ORGANIZATION_NAME,
  TOPICS_PREVIEW_TEXT_LIMIT,
  TOPICS_UNASSIGNED_NAME,
  type TopicDistrict,
  type TopicMessagePage,
  type TopicMessageQuery,
  type TopicOrganization,
  type TopicOrganizationPage,
  type TopicScope,
  type TopicMessage,
  type TopicContract,
} from '@/lib/topics';

// Cloudflare D1 (SQLite) implementation.
//
// D1 has no interactive transactions (`BEGIN`/`COMMIT` do not work over the
// binding). Every write that must be atomic is expressed as `db.batch([...])`,
// which is a single implicit transaction and rolls back as a unit. Anything the
// previous PostgreSQL schema guaranteed with trigger functions (append-only
// history, last active administrator, handover photo, data revision) is still
// enforced in SQL - see db/d1/migrations/0001_init.sql.
//
// Free-plan constraints that shaped the code:
//   * 50 queries per Worker invocation - every method here stays far below.
//   * 100 bound parameters per statement - inserts bind at most 18.
//   * 10 ms CPU per request - no per-row JavaScript loops over result sets.

const iso = () => new Date().toISOString();
/** Fallback `ai_source` for a caller that sends nothing. */
const AI_SOURCE_FALLBACK = AI_SOURCE_MCP;
const logCutoff = () => new Date(Date.now() - ACTIVITY_WINDOW_MS).toISOString();
const ORDER_LENGTH = 1_000_000;
const orderSql = `CASE WHEN e.order_no < ${ORDER_LENGTH} THEN printf('%06d', e.order_no) ELSE CAST(e.order_no AS TEXT) END`;

/**
 * AI/MCP columns (migration 0020). Older deployments read constant fallbacks so
 * a not-yet-applied migration cannot break the equipment list; AI writes are
 * rejected separately (`AI_MIGRATION_REQUIRED`). Attribution has its own
 * fallback because a deployment can have 0020 without 0021.
 */
const aiSelect = (ai: 'on' | 'off', attribution: 'on' | 'off' = 'off') =>
  ai === 'on'
    ? `e.model_ai AS "modelAi",e.description_ai AS "descriptionAi",e.ai_status AS "aiStatus",e.ai_updated_at AS "aiUpdatedAt",e.ai_source AS "aiSource"${attribution === 'on' ? `,e.ai_actor_id AS "aiActorId",e.ai_actor_name AS "aiActorName",e.ai_actor_phone AS "aiActorPhone",e.ai_client_id AS "aiClientId",e.ai_client_name AS "aiClientName",e.ai_reviewer_id AS "aiReviewerId",e.ai_reviewer_name AS "aiReviewerName",e.ai_reviewer_phone AS "aiReviewerPhone"` : `,NULL AS "aiActorId",NULL AS "aiActorName",NULL AS "aiActorPhone",NULL AS "aiClientId",NULL AS "aiClientName",NULL AS "aiReviewerId",NULL AS "aiReviewerName",NULL AS "aiReviewerPhone"`}`
    : `NULL AS "modelAi",NULL AS "descriptionAi",'none' AS "aiStatus",NULL AS "aiUpdatedAt",NULL AS "aiSource",NULL AS "aiActorId",NULL AS "aiActorName",NULL AS "aiActorPhone",NULL AS "aiClientId",NULL AS "aiClientName",NULL AS "aiReviewerId",NULL AS "aiReviewerName",NULL AS "aiReviewerPhone"`;

/** `updated_by_*` snapshots (0022); NULLs until the migration is applied. */
const updatedBySelect = (on: boolean) =>
  on
    ? `e.updated_by_id AS "updatedById",e.updated_by_name AS "updatedByName",e.updated_by_phone AS "updatedByPhone",`
    : `NULL AS "updatedById",NULL AS "updatedByName",NULL AS "updatedByPhone",`;

const equipmentSelect = (
  district: string,
  archiveColumn: string,
  ai: 'on' | 'off',
  attribution: 'on' | 'off' = 'off',
  updatedBy = false,
) => `SELECT e.id,e.short_id AS "shortId",e.public_token AS "publicToken",${orderSql} AS "orderNumber",
 e.name,e.serial_number AS "serialNumber",e.owner_name AS "ownerName",e.phone,e.organization_id AS "organizationId",coalesce(o.name,'') AS "organizationName",${district} AS "organizationDistrictId",
 e.issue,e.status,e.kind,e.photo_id AS "photoId",coalesce(p.path,p.url) AS "photoUrl",e.receipt_id AS "receiptId",coalesce(r.path,r.url) AS "receiptUrl",
 e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.updated_at AS "updatedAt",e.repaired_at AS "repairedAt",e.unrepaired_at AS "unrepairedAt",e.returned_at AS "returnedAt",e.version,${archiveColumn} AS "archivedAt",${updatedBySelect(updatedBy)}
 coalesce(e.repair_note,'') AS "repairNote",coalesce(e.accessories,'[]') AS accessories,${aiSelect(ai, attribution)},e.created_by AS "createdById",coalesce(e.created_by_name,u.full_name) AS "createdByName",
 CASE WHEN e.created_by_name IS NULL OR e.created_by_name=u.full_name THEN u.phone ELSE '' END AS "createdByPhone",
 CASE WHEN e.created_by_name IS NULL OR e.created_by_name=u.full_name THEN coalesce(a.path,a.url) END AS "createdByAvatarUrl"
 FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id
 LEFT JOIN uploads p ON p.id=e.photo_id AND p.workspace_id=e.workspace_id LEFT JOIN uploads r ON r.id=e.receipt_id AND r.workspace_id=e.workspace_id
 JOIN users u ON u.id=e.created_by AND u.workspace_id=e.workspace_id
 LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id`;

const topicFrom = `FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id
 LEFT JOIN topic_reads r ON r.workspace_id=e.workspace_id AND r.equipment_id=e.id AND r.user_id=?`;

const userSelect = `SELECT u.id,u.workspace_id AS "workspaceId",u.full_name AS "fullName",u.phone,u.role,u.is_active AS active,u.created_at AS "createdAt",coalesce(a.path,a.url) AS "avatarUrl" FROM users u LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id`;

const logSelect = (fullAccess = false) => `SELECT l.id,l.equipment_id AS "equipmentId",e.name AS "equipmentName",${orderSql} AS "orderNumber",l.actor_name AS "actorName",coalesce(actor_avatar.path,actor_avatar.url) AS "actorAvatarUrl",l.action,l.from_status AS "fromStatus",l.to_status AS "toStatus",l.created_at AS "createdAt",l.changes${fullAccess ? `,l.source,l.client_id AS "clientId",l.client_name AS "clientName"` : `,'web' AS source,NULL AS "clientId",NULL AS "clientName"`}
 FROM repair_logs l JOIN equipment e ON e.id=l.equipment_id AND e.workspace_id=l.workspace_id
 LEFT JOIN users actor ON actor.id=l.actor_id AND actor.workspace_id=l.workspace_id AND actor.full_name=l.actor_name
 LEFT JOIN uploads actor_avatar ON actor_avatar.id=actor.avatar_id AND actor_avatar.workspace_id=actor.workspace_id`;

/** Escape LIKE wildcards; SQLite treats `\` as the escape character here. */
function like(value: string) {
  return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}

/**
 * Build the haystack that powers search. Both the raw values and their
 * alphabet-normalized forms (Cyrillic → Latin) are stored, so a Cyrillic query
 * finds a Latin device name and vice versa.
 */
const searchText = (
  name: string,
  serial: string,
  owner: string,
  phone: string,
  short: string,
  accessories: readonly string[] = [],
) => {
  const values = [name, serial, owner, phone, short, ...accessories];
  return [...values, ...values.map((value) => normalizeSearch(value))]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
};

/** `accessories` is stored as JSON; a malformed legacy value must not break a row. */
function parseAccessories(value: unknown): string[] {
  if (Array.isArray(value)) return normalizeAccessoryList(value as string[]);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? normalizeAccessoryList(parsed as string[]) : [];
  } catch {
    return [];
  }
}

// Search only the name portion of the unique key, not the district namespace.
const organizationSearchName = 'substr(o.normalized_name,instr(o.normalized_name,char(31))+1)';
const missingDistrictColumn = (error: unknown) =>
  error instanceof Error &&
  /(?:no such column:\s*(?:o\.)?|has no column named\s+)district_id\b/i.test(error.message);
const missingVoiceAssistantColumn = (error: unknown) =>
  error instanceof Error &&
  /(?:no such column:\s*(?:w\.)?|has no column named\s+)voice_assistant_enabled\b/i.test(
    error.message,
  );
const missingAiColumn = (error: unknown) =>
  error instanceof Error &&
  /(?:no such column:\s*(?:e\.)?|has no column named\s+)ai_status\b/i.test(error.message);
const missingAiAttributionColumn = (error: unknown) =>
  error instanceof Error &&
  /(?:no such column:\s*(?:e\.)?|has no column named\s+)ai_actor_id\b/i.test(error.message);
const missingTable = (error: unknown, table: string) =>
  error instanceof Error && new RegExp(`no such table:\\s*${table}\\b`, 'i').test(error.message);
const missingArchiveColumn = (error: unknown) =>
  error instanceof Error &&
  /(?:no such column:\s*(?:e\.)?|has no column named\s+)archived_at\b/i.test(error.message);

const unavailableDistrictDirectory = () =>
  new AppError(503, 'Tumanlar ro‘yxati hali yuklanmagan', 'DIRECTORY_NOT_AVAILABLE');

function districtWriteError(error: unknown, districtId?: string | null) {
  if (!districtId || !(error instanceof Error)) return error;
  if (missingDistrictColumn(error)) return unavailableDistrictDirectory();
  if (/FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(error.message))
    return new AppError(400, 'Tanlangan tuman topilmadi', 'INVALID_DISTRICT');
  return error;
}

/** Old deployments may not have applied 0013 yet. There is no schema probe on
 * the normal path, and unrelated SQL failures are never swallowed. */
async function withOrganizationDistrict<T>(query: (district: string) => Promise<T>) {
  try {
    return await query('o.district_id');
  } catch (error) {
    if (!missingDistrictColumn(error)) throw error;
    return query('NULL');
  }
}

/** New array fields win; the old single-id fields remain a supported fallback. */
function resolveImageIds(
  ids: string[] | undefined,
  primaryId: string | null | undefined,
  current: EquipmentImage[] = [],
) {
  if (ids !== undefined) return ids;
  if (primaryId !== undefined) return primaryId ? [primaryId] : [];
  return current.map((image) => image.id);
}

const todayKey = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);

/** Start of the given Tashkent (UTC+5) day, as an ISO UTC timestamp. */
const dayStart = (day: string) => new Date(`${day}T00:00:00.000+05:00`).toISOString();

type Row = Record<string, unknown>;

/** SQL returns 0/1 for booleans; the API contract uses real booleans. */
function workspace(row: Row): Workspace {
  return {
    id: row.id as string,
    name: row.name as string,
    city: row.city as string,
    requireHandoverPhoto: !!row.requireHandoverPhoto,
    voiceAssistantEnabled: !!row.voiceAssistantEnabled,
    logoId: (row.logoId as string | null) ?? null,
    logoUrl: (row.logoUrl as string | null) ?? null,
    qrSettings: (() => {
      try {
        const parsed = JSON.parse(String(row.qrSettings ?? '{}'));
        return { ...DEFAULT_QR_PAGE_SETTINGS, ...parsed };
      } catch {
        return { ...DEFAULT_QR_PAGE_SETTINGS };
      }
    })(),
    dataVersion: Number(row.dataVersion),
  };
}
function user(row: Row): User {
  return {
    id: row.id as string,
    workspaceId: row.workspaceId as string,
    fullName: row.fullName as string,
    phone: row.phone as string,
    role: row.role as 'admin' | 'worker',
    avatarUrl: (row.avatarUrl as string | null) ?? null,
    active: !!row.active,
    createdAt: row.createdAt as string,
  };
}
/** One equipment row projected onto the AI/MCP fields only. */
function aiSnapshot(row: Row): EquipmentAiSnapshot {
  return {
    modelAi: (row.modelAi as string | null) ?? null,
    descriptionAi: (row.descriptionAi as string | null) ?? null,
    aiStatus: ((row.aiStatus as AiStatus) ?? 'none') as AiStatus,
    aiUpdatedAt: (row.aiUpdatedAt as string | null) ?? null,
    aiSource: (row.aiSource as string | null) ?? null,
    aiActorId: (row.aiActorId as string | null) ?? null,
    aiActorName: (row.aiActorName as string | null) ?? null,
    aiActorPhone: (row.aiActorPhone as string | null) ?? null,
    aiClientId: (row.aiClientId as string | null) ?? null,
    aiClientName: (row.aiClientName as string | null) ?? null,
    aiReviewerId: (row.aiReviewerId as string | null) ?? null,
    aiReviewerName: (row.aiReviewerName as string | null) ?? null,
    aiReviewerPhone: (row.aiReviewerPhone as string | null) ?? null,
  };
}

function contractResult(row: Row | null): TopicContract | null {
  if (!row?.issuedAt) return null;
  const result: TopicContract = {
    issuedAt: row.issuedAt as string,
    note: (row.note as string | null) ?? '',
  };
  for (const key of [
    'issuedById',
    'issuedByName',
    'issuedByPhone',
    'updatedById',
    'updatedByName',
    'updatedAt',
  ] as const) {
    if (row[key] !== null && row[key] !== undefined)
      result[key] = row[key] as never;
  }
  return result;
}

function aiAction(row: Row): EquipmentAiAction {
  return {
    id: row.id as string,
    action: row.action as EquipmentAiAction['action'],
    actorId: (row.actorId as string | null) ?? null,
    actorName: (row.actorName as string | null) ?? null,
    actorPhone: (row.actorPhone as string | null) ?? null,
    clientId: (row.clientId as string | null) ?? null,
    clientName: (row.clientName as string | null) ?? null,
    source: row.source as string,
    createdAt: row.createdAt as string,
  };
}

function repairLog(row: Row): RepairLog {
  let changes: Record<string, unknown> = {};
  try {
    changes = JSON.parse((row.changes as string) || '{}');
  } catch {
    /* A malformed historical row must not break the whole history list. */
  }
  return {
    id: row.id as string,
    equipmentId: row.equipmentId as string,
    equipmentName: row.equipmentName as string,
    orderNumber: row.orderNumber as string,
    actorName: row.actorName as string,
    actorAvatarUrl: (row.actorAvatarUrl as string | null) ?? null,
    action: row.action as RepairLog['action'],
    fromStatus: (row.fromStatus as EquipmentStatus | null) ?? null,
    toStatus: row.toStatus as EquipmentStatus,
    createdAt: row.createdAt as string,
    changes,
    source: (row.source as RepairLog['source']) ?? 'web',
    clientId: (row.clientId as string | null) ?? null,
    clientName: (row.clientName as string | null) ?? null,
  };
}

function auditEntry(row: Row): AuditEntry {
  const parse = (value: unknown): Record<string, unknown> => {
    try {
      const parsed = JSON.parse(String(value ?? '{}'));
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  return {
    id: row.id as string,
    workspaceId: row.workspaceId as string,
    actorId: (row.actorId as string | null) ?? null,
    actorName: row.actorName as string,
    actorRole: (row.actorRole as string | null) ?? null,
    source: ((row.source as string) === 'mcp' ? 'mcp' : 'web') as AuditEntry['source'],
    clientId: (row.clientId as string | null) ?? null,
    clientName: (row.clientName as string | null) ?? null,
    action: row.action as string,
    entityType: row.entityType as string,
    entityId: (row.entityId as string | null) ?? null,
    summary: (row.summary as string) ?? '',
    before: parse(row.beforeValue),
    after: parse(row.afterValue),
    createdAt: row.createdAt as string,
  };
}

function repairEntryRow(row: Row): RepairEntry {
  let parts: RepairPartUse[] = [];
  try {
    const parsed: unknown = JSON.parse(String(row.parts ?? '[]'));
    if (Array.isArray(parsed))
      parts = parsed.filter(
        (item): item is RepairPartUse =>
          !!item && typeof item === 'object' && typeof (item as RepairPartUse).name === 'string',
      );
  } catch {
    parts = [];
  }
  return {
    id: row.id as string,
    equipmentId: row.equipmentId as string,
    actorId: (row.actorId as string | null) ?? null,
    actorName: row.actorName as string,
    actorPhone: (row.actorPhone as string | null) ?? null,
    source: ((row.source as string) === 'mcp' ? 'mcp' : 'web') as RepairEntry['source'],
    clientId: (row.clientId as string | null) ?? null,
    clientName: (row.clientName as string | null) ?? null,
    fixed: (row.fixed as string) ?? '',
    notes: (row.notes as string) ?? '',
    parts,
    outcome: row.outcome as RepairEntry['outcome'],
    createdAt: row.createdAt as string,
  };
}

export class D1Repository implements Repository {
  private archiveColumnPromise?: Promise<string>;

  constructor(private db: D1Database) {}

  /**
   * Older deployed databases may not have migration 0019 yet. Keep their
   * normal reads working by using a constant NULL expression until the column
   * exists; archive writes are rejected separately in updateEquipment.
   */
  private archiveColumn() {
    this.archiveColumnPromise ??= this.db
      .prepare('SELECT archived_at FROM equipment LIMIT 1')
      .first()
      .then(() => 'e.archived_at')
      .catch((error: unknown) => {
        if (missingArchiveColumn(error)) return 'NULL';
        throw error;
      });
    return this.archiveColumnPromise;
  }

  private aiColumnPromise?: Promise<'on' | 'off'>;

  /** Whether migration 0020 (AI columns) is applied on this database. */
  private aiColumn() {
    this.aiColumnPromise ??= this.db
      .prepare('SELECT ai_status FROM equipment LIMIT 1')
      .first()
      .then(() => 'on' as const)
      .catch((error: unknown) => {
        if (missingAiColumn(error)) return 'off' as const;
        throw error;
      });
    return this.aiColumnPromise;
  }

  private aiAttributionPromise?: Promise<'on' | 'off'>;
  /** Whether migration 0021's denormalised AI attribution columns exist. */
  private aiAttribution() {
    this.aiAttributionPromise ??= this.db
      .prepare('SELECT ai_actor_id FROM equipment LIMIT 1')
      .first()
      .then(() => 'on' as const)
      .catch((error: unknown) => {
        if (missingAiAttributionColumn(error)) return 'off' as const;
        throw error;
      });
    return this.aiAttributionPromise;
  }

  private aiAuditPromise?: Promise<boolean>;
  private aiAudit() {
    this.aiAuditPromise ??= this.db
      .prepare('SELECT 1 FROM equipment_ai_actions LIMIT 1')
      .first()
      .then(() => true)
      .catch((error: unknown) => {
        if (missingTable(error, 'equipment_ai_actions')) return false;
        throw error;
      });
    return this.aiAuditPromise;
  }

  private contractAuditPromise?: Promise<boolean>;
  private contractAudit() {
    this.contractAuditPromise ??= this.db
      .prepare('SELECT issued_by_id FROM topic_contracts LIMIT 1')
      .first()
      .then(() => true)
      .catch((error: unknown) => {
        if (missingAiAttributionColumn(error) || /issued_by_id/i.test(String(error))) return false;
        if (missingTable(error, 'topic_contracts')) return false;
        throw error;
      });
    return this.contractAuditPromise;
  }

  private fullAccessPromise?: Promise<boolean>;
  /** Whether migration 0022 (source/audit/repair entries/stock) is applied. */
  private fullAccess() {
    this.fullAccessPromise ??= (async () => {
      try {
        await this.db.prepare('SELECT source FROM repair_logs LIMIT 1').first();
        await this.db.prepare('SELECT 1 FROM repair_entries LIMIT 1').first();
        await this.db.prepare('SELECT 1 FROM audit_log LIMIT 1').first();
        return true;
      } catch (error: unknown) {
        if (
          error instanceof Error &&
          /(?:no such column|no such table|has no column named)\b/i.test(error.message)
        )
          return false;
        throw error;
      }
    })();
    return this.fullAccessPromise;
  }

  async getWorkspace(id: string) {
    const query = (voiceAssistantColumn: string) =>
      this.db
        .prepare(
          `SELECT w.id,w.name,w.city,w.require_handover_photo AS "requireHandoverPhoto",${voiceAssistantColumn} AS "voiceAssistantEnabled",w.logo_id AS "logoId",coalesce(l.path,l.url) AS "logoUrl",w.qr_settings AS "qrSettings",w.data_version AS "dataVersion"
           FROM workspaces w LEFT JOIN uploads l ON l.id=w.logo_id AND l.workspace_id=w.id
           WHERE w.id=?`,
        )
        .bind(id)
        .first<Row>();
    let row: Row | null;
    try {
      row = await query('w.voice_assistant_enabled');
    } catch (error) {
      // Read older deployments as disabled until migration 0017 is applied.
      if (!missingVoiceAssistantColumn(error)) throw error;
      row = await query('0');
    }
    assert(row, 404, 'Ish maydoni topilmadi');
    return workspace(row);
  }

  async updateWorkspace(
    id: string,
    input: {
      name: string;
      city: string;
      requireHandoverPhoto: boolean;
      voiceAssistantEnabled?: boolean;
      logoId?: string | null;
      qrSettings?: import('@/lib/types').QrPageSettings;
    },
  ) {
    await this.validUpload(id, input.logoId, 'avatar');
    const update = async (withVoiceAssistant: boolean) => {
      const assignments = ['name=?', 'city=?', 'require_handover_photo=?'];
      const values: (string | number | null)[] = [
        input.name,
        input.city,
        input.requireHandoverPhoto ? 1 : 0,
      ];
      if (input.logoId !== undefined) {
        assignments.push('logo_id=?');
        values.push(input.logoId);
      }
      if (withVoiceAssistant) {
        assignments.push('voice_assistant_enabled=coalesce(?,voice_assistant_enabled)');
        values.push(
          input.voiceAssistantEnabled === undefined ? null : input.voiceAssistantEnabled ? 1 : 0,
        );
      }
      assignments.push('qr_settings=coalesce(?,qr_settings)', 'data_version=data_version+1');
      values.push(input.qrSettings ? JSON.stringify(input.qrSettings) : null, id);
      await this.db
        .prepare(`UPDATE workspaces SET ${assignments.join(',')} WHERE id=?`)
        .bind(...values)
        .run();
    };
    try {
      await update(true);
    } catch (error) {
      if (!missingVoiceAssistantColumn(error)) throw error;
      assert(
        input.voiceAssistantEnabled !== true,
        503,
        'Ovozli AI sozlamasini yoqish uchun avval D1 migratsiyasini qo‘llang.',
        'VOICE_ASSISTANT_MIGRATION_REQUIRED',
      );
      await update(false);
    }
    return this.getWorkspace(id);
  }

  async userByPhone(phone: string) {
    const row = await this.db
      .prepare(
        `SELECT u.id,u.workspace_id AS "workspaceId",u.full_name AS "fullName",u.phone,u.role,u.is_active AS active,u.created_at AS "createdAt",coalesce(a.path,a.url) AS "avatarUrl",u.password_hash AS "passwordHash" FROM users u LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id WHERE u.phone=? AND u.deleted_at IS NULL`,
      )
      .bind(phone)
      .first<Row>();
    return row
      ? ({ ...user(row), passwordHash: row.passwordHash as string } as UserCredential)
      : null;
  }

  async getUser(id: string) {
    const row = await this.db
      .prepare(userSelect + ' WHERE u.id=? AND u.deleted_at IS NULL')
      .bind(id)
      .first<Row>();
    return row ? user(row) : null;
  }

  async session(id: string) {
    const row = await this.db
      .prepare(
        `SELECT s.expires_at AS "expiresAt",u.id AS "userId" FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>? AND u.is_active=1 AND u.deleted_at IS NULL`,
      )
      .bind(id, iso())
      .first<{ expiresAt: string; userId: string }>();
    if (!row) return null;
    const found = await this.getUser(row.userId);
    return found ? { user: found, expiresAt: row.expiresAt } : null;
  }

  async createSession(id: string, userId: string, expiresAt: string) {
    await this.db
      .prepare('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)')
      .bind(id, userId, expiresAt, iso())
      .run();
  }

  async deleteSession(id: string) {
    await this.db.prepare('DELETE FROM sessions WHERE id=?').bind(id).run();
  }

  async deleteUserSessions(userId: string, exceptId?: string) {
    if (exceptId)
      await this.db
        .prepare('DELETE FROM sessions WHERE user_id=? AND id<>?')
        .bind(userId, exceptId)
        .run();
    else await this.db.prepare('DELETE FROM sessions WHERE user_id=?').bind(userId).run();
  }

  /** Hydrate complete galleries with one query per 80 records (D1's bind limit). */
  private async attachImages(workspaceId: string, records: Equipment[]) {
    if (!records.length) return records;
    const enriched = new Map(
      records.map((record) => [
        record.id,
        {
          ...record,
          accessories: parseAccessories(
            (record as unknown as { accessories?: unknown }).accessories,
          ),
          photos: [] as EquipmentImage[],
          receipts: [] as EquipmentImage[],
        },
      ]),
    );
    for (let offset = 0; offset < records.length; offset += 80) {
      const ids = records.slice(offset, offset + 80).map((record) => record.id);
      const placeholders = ids.map(() => '?').join(',');
      const rows = await this.db
        .prepare(
          `SELECT m.equipment_id AS "equipmentId",m.kind AS "imageKind",m.upload_id AS id,coalesce(u.path,u.url) AS url
           FROM equipment_images m JOIN uploads u ON u.id=m.upload_id AND u.workspace_id=m.workspace_id
           WHERE m.workspace_id=? AND m.equipment_id IN (${placeholders})
           ORDER BY m.equipment_id,m.kind,m.position`,
        )
        .bind(workspaceId, ...ids)
        .all<Row>();
      for (const row of rows.results) {
        const record = enriched.get(row.equipmentId as string);
        if (!record) continue;
        const image = { id: row.id as string, url: row.url as string };
        if (row.imageKind === 'receipt') record.receipts.push(image);
        else record.photos.push(image);
      }
    }
    // Rows written between an old deploy and migration 0004 still render from
    // their primary columns even if an association row is unavailable.
    for (const record of enriched.values()) {
      if (!record.photos.length && record.photoId && record.photoUrl)
        record.photos.push({ id: record.photoId, url: record.photoUrl });
      if (!record.receipts.length && record.receiptId && record.receiptUrl)
        record.receipts.push({ id: record.receiptId, url: record.receiptUrl });
    }
    return records.map((record) => enriched.get(record.id)!);
  }

  async listEquipment(workspaceId: string, query: ListQuery) {
    const [archiveColumn, ai, attribution, full] = await Promise.all([
      this.archiveColumn(),
      this.aiColumn(),
      this.aiAttribution(),
      this.fullAccess(),
    ]);
    const params: unknown[] = [workspaceId];
    let where = ` WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} ${query.archived ? 'IS NOT NULL' : 'IS NULL'}`;
    if (query.status) {
      params.push(query.status);
      where += ' AND e.status=?';
    }
    const createdRange = creationDateRange(query.created);
    if (createdRange) {
      where += ' AND e.created_at>=? AND e.created_at<?';
      params.push(createdRange.from, createdRange.to);
    }
    if (query.organizationId) {
      where += ' AND e.organization_id=?';
      params.push(query.organizationId);
    }
    // MCP helper: devices that still have no AI suggestion at all.
    if (query.onlyMissingAi && ai === 'on')
      where += ` AND (e.model_ai IS NULL OR trim(e.model_ai)='') AND (e.description_ai IS NULL OR trim(e.description_ai)='')`;
    if (query.contractIssued !== undefined)
      where += query.contractIssued
        ? ` AND EXISTS (SELECT 1 FROM topic_contracts c WHERE c.workspace_id=e.workspace_id AND c.equipment_id=e.id AND c.issued_at IS NOT NULL)`
        : ` AND NOT EXISTS (SELECT 1 FROM topic_contracts c WHERE c.workspace_id=e.workspace_id AND c.equipment_id=e.id AND c.issued_at IS NOT NULL)`;
    if (query.search) {
      const pattern = like(normalizeSearch(query.search));
      where += ` AND (e.search_text LIKE ? ESCAPE '\\' OR ${organizationSearchName} LIKE ? ESCAPE '\\' OR ${organizationSearchName} LIKE ? ESCAPE '\\' OR printf('%06d', e.order_no) LIKE ? ESCAPE '\\')`;
      params.push(
        pattern,
        like(normalizeOrganizationName(query.search)),
        like(query.search.trim().toLowerCase()),
        pattern,
      );
    }
    const countRow = await this.db
      .prepare(
        'SELECT COUNT(*) AS total FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id' +
          where,
      )
      .bind(...params)
      .first<{ total: number }>();
    const page = query.page ?? 1;
    const pageSize = query.limit ?? 8;
    const rows = await withOrganizationDistrict((district) =>
      this.db
        .prepare(
          equipmentSelect(district, archiveColumn, ai, attribution, full) +
            where +
            ` ORDER BY e.order_no ${query.sort === 'oldest' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`,
        )
        .bind(...params, pageSize, (page - 1) * pageSize)
        .all<Row>(),
    );
    const items = await this.attachImages(
      workspaceId,
      rows.results.map((r) => r as unknown as Equipment),
    );
    return {
      items,
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  private purgeExpiredLogsStatement(workspaceId: string) {
    return this.db
      .prepare('DELETE FROM repair_logs WHERE workspace_id=? AND created_at<?')
      .bind(workspaceId, logCutoff());
  }

  async getEquipment(
    workspaceId: string,
    id: string,
    { includeArchived = false }: { includeArchived?: boolean } = {},
  ) {
    const [archiveColumn, ai, attribution, audit, full] = await Promise.all([
      this.archiveColumn(),
      this.aiColumn(),
      this.aiAttribution(),
      this.aiAudit(),
      this.fullAccess(),
    ]);
    await this.purgeExpiredLogsStatement(workspaceId).run();
    const row = await withOrganizationDistrict((district) =>
      this.db
        .prepare(
          equipmentSelect(district, archiveColumn, ai, attribution, full) +
            ` WHERE e.workspace_id=? AND e.id=? AND e.deleted_at IS NULL${includeArchived ? '' : ` AND ${archiveColumn} IS NULL`}`,
        )
        .bind(workspaceId, id)
        .first<Row>(),
    );
    if (!row) return null;
    const logs = await this.db
      .prepare(
        logSelect(full) +
          ' WHERE l.workspace_id=? AND l.equipment_id=? ORDER BY l.created_at DESC,l.rowid DESC',
      )
      .bind(workspaceId, id)
      .all<Row>();
    const repairEntries = full ? await this.listRepairEntries(workspaceId, id) : [];
    const aiActions = audit
      ? (
          await this.db
            .prepare(
              `SELECT id,action,actor_id AS "actorId",actor_name AS "actorName",actor_phone AS "actorPhone",client_id AS "clientId",client_name AS "clientName",source,created_at AS "createdAt"
               FROM equipment_ai_actions WHERE workspace_id=? AND equipment_id=? ORDER BY created_at DESC,rowid DESC`,
            )
            .bind(workspaceId, id)
            .all<Row>()
        ).results.map(aiAction)
      : [];
    const [item] = await this.attachImages(workspaceId, [row as unknown as Equipment]);
    return {
      ...item,
      aiActions,
      repairEntries,
      logs: logs.results.map(repairLog),
    };
  }

  async findByCode(workspaceId: string, code: string) {
    const row = await this.db
      .prepare(
        `SELECT e.id FROM equipment e WHERE e.workspace_id=? AND e.deleted_at IS NULL AND (e.short_id=? OR e.public_token=? OR CAST(e.order_no AS TEXT)=? OR e.id=? OR printf('%06d', e.order_no)=?) LIMIT 1`,
      )
      .bind(workspaceId, code, code, code, code, code)
      .first<{ id: string }>();
    // QR codes remain resolvable after archiving. The authenticated resolver
    // returns an archive flag so the scanner can open the archive page instead
    // of the normal equipment details modal.
    return row ? this.getEquipment(workspaceId, row.id, { includeArchived: true }) : null;
  }

  async publicEquipment(token: string) {
    const archiveColumn = await this.archiveColumn();
    const row = await this.db
      .prepare(
        `SELECT e.id,e.workspace_id AS "workspaceId",e.short_id AS "shortId",${orderSql} AS "orderNumber",e.name,e.status,e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.repaired_at AS "repairedAt",e.unrepaired_at AS "unrepairedAt",e.returned_at AS "returnedAt",${archiveColumn} AS "archivedAt",w.name AS "workspaceName",w.qr_settings AS "qrSettings",e.photo_id AS "photoId",
         e.created_by_name AS "acceptedByName",u.full_name AS "acceptedByUserName",
         CASE WHEN e.created_by_name IS NULL OR e.created_by_name=u.full_name THEN u.phone ELSE '' END AS "acceptedByPhone",
         CASE WHEN e.created_by_name IS NULL OR e.created_by_name=u.full_name THEN a.id END AS "acceptedByAvatarId"
         FROM equipment e JOIN workspaces w ON w.id=e.workspace_id
         LEFT JOIN users u ON u.id=e.created_by AND u.workspace_id=e.workspace_id
         LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id
         WHERE e.public_token=? AND e.deleted_at IS NULL`,
      )
      .bind(token)
      .first<Row & { photoId?: string | null }>();
    if (!row) return null;
    const {
      photoId,
      acceptedByName,
      acceptedByUserName,
      acceptedByPhone,
      acceptedByAvatarId,
      ...rest
    } = row;
    const acceptedName = (acceptedByName as string | null) || (acceptedByUserName as string | null);
    return {
      ...(rest as unknown as PublicEquipment & {
        id: string;
        workspaceId: string;
        archivedAt: string | null;
      }),
      photoUrl: photoId ? `/api/public/${token}/photo` : null,
      qrSettings: (() => {
        try {
          return { ...DEFAULT_QR_PAGE_SETTINGS, ...JSON.parse(String(row.qrSettings ?? '{}')) };
        } catch {
          return { ...DEFAULT_QR_PAGE_SETTINGS };
        }
      })(),
      acceptedBy: acceptedName
        ? {
            fullName: acceptedName,
            phone: (acceptedByPhone as string | null) ?? '',
            // Token-scoped: the upload id itself never leaves the server.
            avatarUrl: acceptedByAvatarId ? `/api/public/${token}/avatar` : null,
          }
        : null,
    };
  }

  /**
   * Avatar of the worker who accepted the device, resolved through the device
   * token exactly like the photo. A customer never learns an upload id.
   */
  async publicAvatarUpload(token: string) {
    const row = await this.db
      .prepare(
        `SELECT uo.id,uo.workspace_id AS "workspaceId",uo.owner_id AS "ownerId",uo.kind,coalesce(uo.path,uo.url) AS url,uo.mime,uo.size_bytes AS size,uo.path,uo.data,uo.storage
         FROM equipment e
         JOIN users usr ON usr.id=e.created_by AND usr.workspace_id=e.workspace_id
         JOIN uploads uo ON uo.id=usr.avatar_id AND uo.workspace_id=e.workspace_id
         WHERE e.public_token=? AND e.deleted_at IS NULL`,
      )
      .bind(token)
      .first<Upload>();
    return row ? { ...row, size: Number(row.size) } : null;
  }

  /**
   * Photo belonging to a publicly tracked device, resolved by the device token.
   * The upload id never leaves the server, so a customer link can only ever
   * reach its own device photo.
   */
  async publicPhotoUpload(token: string) {
    const row = await this.db
      .prepare(
        `SELECT u.id,u.workspace_id AS "workspaceId",u.owner_id AS "ownerId",u.kind,coalesce(u.path,u.url) AS url,u.mime,u.size_bytes AS size,u.path,u.data,u.storage
         FROM equipment e JOIN uploads u ON u.id=e.photo_id AND u.workspace_id=e.workspace_id
         WHERE e.public_token=? AND e.deleted_at IS NULL`,
      )
      .bind(token)
      .first<Upload>();
    return row ? { ...row, size: Number(row.size) } : null;
  }

  /** Insert/reuse by workspace, district and normalized name. A foreign key
   * validates the district during the write; there is no reference lookup. */
  private async organization(workspaceId: string, name: string, districtId?: string | null) {
    const trimmed = name.trim();
    assertOrganizationName(trimmed, districtId);
    if (!trimmed) return null;
    const now = iso();
    const key = organizationLookupKey(trimmed, districtId);
    const values = [crypto.randomUUID(), workspaceId, trimmed, key, now, now];
    if (districtId) values.push(districtId);
    try {
      const inserted = await this.db
        .prepare(
          `INSERT INTO organizations(id,workspace_id,name,normalized_name,created_at,updated_at${districtId ? ',district_id' : ''})
           VALUES(?,?,?,?,?,?${districtId ? ',?' : ''}) ON CONFLICT(workspace_id,normalized_name) DO NOTHING RETURNING id`,
        )
        .bind(...values)
        .first<{ id: string }>();
      if (inserted) return inserted.id;
    } catch (error) {
      throw districtWriteError(error, districtId);
    }
    const existing = await this.db
      .prepare('SELECT id FROM organizations WHERE workspace_id=? AND normalized_name=?')
      .bind(workspaceId, key)
      .first<{ id: string }>();
    return existing?.id ?? null;
  }

  private async validUploads(workspaceId: string, ids: string[], kind: Upload['kind']) {
    assert(ids.length <= 10 && new Set(ids).size === ids.length, 400, 'Rasmlar ro‘yxati noto‘g‘ri');
    if (!ids.length) return;
    const rows = await this.db
      .prepare(
        `SELECT id FROM uploads WHERE workspace_id=? AND kind=? AND id IN (${ids.map(() => '?').join(',')})`,
      )
      .bind(workspaceId, kind, ...ids)
      .all<{ id: string }>();
    assert(rows.results.length === ids.length, 400, 'Rasm topilmadi yoki turi noto‘g‘ri');
  }

  private async validUpload(
    workspaceId: string,
    id: string | null | undefined,
    kind: Upload['kind'],
  ) {
    if (id) await this.validUploads(workspaceId, [id], kind);
  }

  async createEquipment(user: User, input: EquipmentInput, meta?: AuditMeta) {
    const photoIds = resolveImageIds(input.photoIds, input.photoId);
    await this.validUploads(user.workspaceId, photoIds, 'equipment');
    const orgId = await this.organization(
      user.workspaceId,
      input.organizationName,
      input.organizationDistrictId,
    );
    // Single atomic statement: two concurrent intakes can never share an order.
    const counter = await this.db
      .prepare(
        `INSERT INTO workspace_counters(workspace_id,last_order) VALUES(?,1)
         ON CONFLICT(workspace_id) DO UPDATE SET last_order=workspace_counters.last_order+1
         RETURNING last_order`,
      )
      .bind(user.workspaceId)
      .first<{ last_order: number }>();
    assert(counter, 500, 'Buyurtma hisoblagichi topilmadi', 'COUNTER_MISSING');
    const orderNo = Number(counter.last_order),
      id = crypto.randomUUID(),
      short = shortId(),
      createdAt = iso(),
      kind = input.kind ?? inferKind(input.name),
      breakdownAt = input.breakdownAt ? new Date(input.breakdownAt).toISOString() : createdAt,
      // Optional intake fields get a printable placeholder instead of ''.
      serialNumber = fallbackSerialNumber(input.serialNumber),
      ownerName = fallbackOwnerName(input.ownerName),
      accessories = normalizeAccessoryList(input.accessories);
    const insert = this.db.prepare(
      `INSERT INTO equipment(id,workspace_id,order_no,short_id,public_token,name,serial_number,owner_name,phone,organization_id,issue,kind,status,photo_id,breakdown_at,created_by,created_by_name,created_at,updated_at,search_text,accessories)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'repairing',?,?,?,?,?,?,?,?)`,
    );
    const full = await this.fullAccess();
    const log = this.db.prepare(
      full
        ? `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at,source,client_id,client_name)
       VALUES(?,?,?,?,?,'created',NULL,'repairing',?,?,?,?,?)`
        : `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
       VALUES(?,?,?,?,?,'created',NULL,'repairing',?,?)`,
    );
    const statements: D1PreparedStatement[] = [
      this.purgeExpiredLogsStatement(user.workspaceId),
      insert.bind(
        id,
        user.workspaceId,
        orderNo,
        short,
        randomId(24),
        input.name,
        serialNumber,
        ownerName,
        input.phone,
        orgId,
        input.issue,
        kind,
        photoIds[0] ?? null,
        breakdownAt,
        user.id,
        user.fullName,
        createdAt,
        createdAt,
        searchText(input.name, serialNumber, ownerName, input.phone, short, accessories),
        JSON.stringify(accessories),
      ),
      log.bind(
        crypto.randomUUID(),
        user.workspaceId,
        id,
        user.id,
        user.fullName,
        JSON.stringify({
          after: { status: 'repairing', name: input.name },
          source: meta?.source ?? 'web',
        }),
        createdAt,
        ...(full
          ? [meta?.source ?? 'web', meta?.clientId ?? null, meta?.clientName ?? null]
          : []),
      ),
    ];
    for (const [position, uploadId] of photoIds.entries())
      statements.push(
        this.db
          .prepare(
            `INSERT INTO equipment_images(workspace_id,equipment_id,upload_id,kind,position,created_at)
             VALUES(?,?,?,'equipment',?,?)`,
          )
          .bind(user.workspaceId, id, uploadId, position, createdAt),
      );
    // One implicit transaction: equipment, audit entry and the whole gallery.
    await this.db.batch(statements);
    return (await this.getEquipment(user.workspaceId, id))!;
  }

  async updateEquipment(user: User, id: string, input: EquipmentUpdate, meta?: AuditMeta) {
    const archiveColumn = await this.archiveColumn();
    if (input.archived !== undefined)
      assert(
        archiveColumn !== 'NULL',
        503,
        'Arxiv funksiyasi uchun avval D1 migratsiyasini qo‘llang.',
        'ARCHIVE_MIGRATION_REQUIRED',
      );
    const current = await this.getEquipment(user.workspaceId, id, { includeArchived: true });
    assert(current, 404, 'Qurilma topilmadi');
    const hasOtherChanges = Object.entries(input).some(
      ([key, value]) => key !== 'version' && key !== 'archived' && value !== undefined,
    );
    assert(
      !current.archivedAt || (input.archived === false && !hasOtherChanges),
      409,
      'Arxivlangan qurilmani avval arxivdan chiqaring.',
      'EQUIPMENT_ARCHIVED',
    );
    assert(
      current.version === input.version,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    const photoIds = resolveImageIds(input.photoIds, input.photoId, current.photos),
      receiptIds = resolveImageIds(input.receiptIds, input.receiptId, current.receipts),
      photoId = photoIds[0] ?? null,
      receiptId = receiptIds[0] ?? null;
    await this.validUploads(user.workspaceId, photoIds, 'equipment');
    await this.validUploads(user.workspaceId, receiptIds, 'receipt');
    const status: EquipmentStatus = input.status ?? current.status,
      w = await this.getWorkspace(user.workspaceId);
    assert(
      !(status === 'returned' && w.requireHandoverPhoto && !receiptId),
      400,
      'Topshirish rasmi majburiy',
    );
    const organization = updatedOrganization(current, input);
    const orgId = organization
      ? await this.organization(user.workspaceId, organization.name, organization.districtId)
      : current.organizationId;
    const now = iso();
    const archivedAt =
      input.archived === true
        ? now
        : input.archived === false
          ? null
          : (current.archivedAt ?? null);
    // repaired_at / unrepaired_at / returned_at follow the status; the shared
    // helper keeps this identical to the demo repository and to the CHECK
    // constraint the database enforces.
    const { repairedAt, unrepairedAt, returnedAt } = repairStageDates(status, current, now);
    const name = input.name ?? current.name,
      serialNumber = fallbackSerialNumber(input.serialNumber ?? current.serialNumber),
      ownerName = fallbackOwnerName(input.ownerName ?? current.ownerName),
      phone = input.phone ?? current.phone,
      issue = input.issue ?? current.issue,
      repairNote = input.repairNote === undefined ? current.repairNote : input.repairNote.trim(),
      accessories =
        input.accessories === undefined
          ? current.accessories
          : normalizeAccessoryList(input.accessories),
      kind = input.kind ?? (input.name ? inferKind(input.name) : current.kind),
      breakdownAt = input.breakdownAt
        ? new Date(input.breakdownAt).toISOString()
        : current.breakdownAt;
    const short = current.shortId;
    const nextVersion = current.version + 1;
    const before: Record<string, unknown> = {},
      after: Record<string, unknown> = {};
    const diff = (key: string, from: unknown, to: unknown) => {
      if (from !== to) {
        before[key] = from;
        after[key] = to;
      }
    };
    diff('name', current.name, name);
    diff('serialNumber', current.serialNumber, serialNumber);
    diff('ownerName', current.ownerName, ownerName);
    diff('phone', current.phone, phone);
    diff('issue', current.issue, issue);
    diff('kind', current.kind, kind);
    diff('status', current.status, status);
    diff('archivedAt', current.archivedAt ?? null, archivedAt);
    diff('repairNote', current.repairNote, repairNote);
    diff('accessories', JSON.stringify(current.accessories), JSON.stringify(accessories));
    diff('organizationId', current.organizationId, orgId);
    diff(
      'photoIds',
      JSON.stringify(current.photos.map((image) => image.id)),
      JSON.stringify(photoIds),
    );
    diff(
      'receiptIds',
      JSON.stringify(current.receipts.map((image) => image.id)),
      JSON.stringify(receiptIds),
    );
    const action: RepairLog['action'] = current.status === status ? 'updated' : 'status_changed';
    const full = await this.fullAccess();
    const changes = JSON.stringify({ before, after, source: meta?.source ?? 'web' });

    const update = this.db.prepare(
      `UPDATE equipment SET name=?,serial_number=?,owner_name=?,phone=?,organization_id=?,issue=?,photo_id=?,receipt_id=?,status=?,breakdown_at=?,repaired_at=?,unrepaired_at=?,returned_at=?,kind=?,repair_note=?,search_text=?,accessories=?${archiveColumn === 'NULL' ? '' : ',archived_at=?'}${full ? ',updated_by_id=?,updated_by_name=?,updated_by_phone=?' : ''},version=version+1,updated_at=?
       WHERE workspace_id=? AND id=? AND version=? AND deleted_at IS NULL RETURNING id`,
    );
    // The audit row is only written when the guarded UPDATE actually applied,
    // so a version conflict can never produce a false history entry.
    const log = this.db.prepare(
      full
        ? `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at,source,client_id,client_name)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?
       WHERE EXISTS(SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?)`
        : `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
       SELECT ?,?,?,?,?,?,?,?,?,?
       WHERE EXISTS(SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?)`,
    );
    const updateValues: unknown[] = [
      name,
      serialNumber,
      ownerName,
      phone,
      orgId,
      issue,
      photoId,
      receiptId,
      status,
      breakdownAt,
      repairedAt,
      unrepairedAt,
      returnedAt,
      kind,
      repairNote,
      searchText(name, serialNumber, ownerName, phone, short, accessories),
      JSON.stringify(accessories),
    ];
    if (archiveColumn !== 'NULL') updateValues.push(archivedAt);
    if (full) updateValues.push(user.id, user.fullName, user.phone);
    updateValues.push(now, user.workspaceId, id, input.version);
    const statements: D1PreparedStatement[] = [
      update.bind(...updateValues),
      log.bind(
        crypto.randomUUID(),
        user.workspaceId,
        id,
        user.id,
        user.fullName,
        action,
        current.status,
        status,
        changes,
        now,
        ...(full ? [meta?.source ?? 'web', meta?.clientId ?? null, meta?.clientName ?? null] : []),
        user.workspaceId,
        id,
        nextVersion,
      ),
    ];
    // Gallery changes are guarded by the new version too. If the optimistic
    // update lost a race, neither history nor image order can be changed.
    for (const [imageKind, ids] of [
      ['equipment', photoIds],
      ['receipt', receiptIds],
    ] as const) {
      statements.push(
        this.db
          .prepare(
            `DELETE FROM equipment_images WHERE workspace_id=? AND equipment_id=? AND kind=?
             AND EXISTS(SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?)`,
          )
          .bind(user.workspaceId, id, imageKind, user.workspaceId, id, nextVersion),
      );
      for (const [position, uploadId] of ids.entries())
        statements.push(
          this.db
            .prepare(
              `INSERT INTO equipment_images(workspace_id,equipment_id,upload_id,kind,position,created_at)
               SELECT ?,?,?,?,?,? WHERE EXISTS(
                 SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?
               )`,
            )
            .bind(
              user.workspaceId,
              id,
              uploadId,
              imageKind,
              position,
              now,
              user.workspaceId,
              id,
              nextVersion,
            ),
        );
    }
    const [updated] = await this.db.batch<{ id: string }>([
      ...statements,
      this.purgeExpiredLogsStatement(user.workspaceId),
    ]);
    // D1 does not report a reliable per-statement `meta.changes` inside a
    // batch, so the guarded UPDATE proves it applied by returning the row.
    assert(
      updated.results.length === 1,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    return (await this.getEquipment(user.workspaceId, id, { includeArchived: true }))!;
  }

  private aiAuditStatement(
    workspaceId: string,
    id: string,
    action: EquipmentAiAction['action'],
    now: string,
    source: string,
    attribution?: { actor?: User; clientId?: string | null; clientName?: string | null },
    expectedVersion?: number,
  ) {
    const actor = attribution?.actor;
    return this.db
      .prepare(
        `INSERT INTO equipment_ai_actions(id,workspace_id,equipment_id,action,actor_id,actor_name,actor_phone,client_id,client_name,source,created_at)
         SELECT ?,?,?,?,?,?,?,?,?,?,? FROM equipment
         WHERE workspace_id=? AND id=? AND deleted_at IS NULL${expectedVersion === undefined ? '' : ' AND version=?'}`,
      )
      .bind(
        crypto.randomUUID(),
        workspaceId,
        id,
        action,
        actor?.id ?? null,
        actor?.fullName ?? null,
        actor?.phone ?? null,
        attribution?.clientId ?? null,
        attribution?.clientName ?? null,
        source.slice(0, AI_SOURCE_MAX) || AI_SOURCE_FALLBACK,
        now,
        workspaceId,
        id,
        ...(expectedVersion === undefined ? [] : [expectedVersion]),
      );
  }

  /**
   * The only write path the MCP server has (migrations 0020 and 0021).
   *
   * The statement lists the AI columns and nothing else, so no tool - not even
   * a malformed one - can reach `name`, `issue`, photos, status or the version
   * counter. `ai_status` always returns to `draft`: an approved value must be
   * reviewed again as soon as the model changes it.
   */
  async updateEquipmentAi(
    workspaceId: string,
    id: string,
    draft: EquipmentAiDraft,
    source: string,
    attribution?: { actor?: User; clientId?: string | null; clientName?: string | null },
  ) {
    const [ai, attributionOn, audit] = await Promise.all([
      this.aiColumn(),
      this.aiAttribution(),
      this.aiAudit(),
    ]);
    assert(
      ai === 'on',
      503,
      'AI maydonlari uchun avval D1 migratsiyasini qo‘llang (0020).',
      'AI_MIGRATION_REQUIRED',
    );
    const now = iso();
    const cleanSource = source.slice(0, AI_SOURCE_MAX) || AI_SOURCE_FALLBACK;
    const actor = attribution?.actor;
    const returning = `id,model_ai AS "modelAi",description_ai AS "descriptionAi",ai_status AS "aiStatus",ai_updated_at AS "aiUpdatedAt",ai_source AS "aiSource"${attributionOn === 'on' ? `,ai_actor_id AS "aiActorId",ai_actor_name AS "aiActorName",ai_actor_phone AS "aiActorPhone",ai_client_id AS "aiClientId",ai_client_name AS "aiClientName",ai_reviewer_id AS "aiReviewerId",ai_reviewer_name AS "aiReviewerName",ai_reviewer_phone AS "aiReviewerPhone"` : ''}`;
    const statements = [
      this.db
        .prepare(
          `UPDATE equipment SET model_ai=?,description_ai=?,ai_updated_at=?,ai_source=?,ai_status='draft'${attributionOn === 'on' ? `,ai_actor_id=?,ai_actor_name=?,ai_actor_phone=?,ai_client_id=?,ai_client_name=?,ai_reviewer_id=NULL,ai_reviewer_name=NULL,ai_reviewer_phone=NULL` : ''}
           WHERE workspace_id=? AND id=? AND deleted_at IS NULL
           RETURNING ${returning}`,
        )
        .bind(
          draft.modelAi,
          draft.descriptionAi,
          now,
          cleanSource,
          ...(attributionOn === 'on'
            ? [
                actor?.id ?? null,
                actor?.fullName ?? null,
                actor?.phone ?? null,
                attribution?.clientId ?? null,
                attribution?.clientName ?? null,
              ]
            : []),
          workspaceId,
          id,
        ),
    ];
    if (audit) statements.push(this.aiAuditStatement(workspaceId, id, 'draft', now, cleanSource, attribution));
    const results = await this.db.batch<Row>(statements);
    const row = results[0]?.results[0];
    if (!row) return null;
    return { id: row.id as string, ...aiSnapshot(row) };
  }

  /** Merge a reviewed draft into the real record (administrator action). */
  async approveEquipmentAi(user: User, id: string, meta?: AuditMeta): Promise<EquipmentAiApproveResult> {
    assert(user.role === 'admin', 403, 'AI taklifini faqat administrator tasdiqlay oladi.', 'FORBIDDEN');
    const [ai, attributionOn, audit] = await Promise.all([
      this.aiColumn(),
      this.aiAttribution(),
      this.aiAudit(),
    ]);
    assert(
      ai === 'on',
      503,
      'AI maydonlari uchun avval D1 migratsiyasini qo‘llang (0020).',
      'AI_MIGRATION_REQUIRED',
    );
    const archiveColumn = await this.archiveColumn();
    const row = await this.db
      .prepare(
        `SELECT e.id,e.name,e.issue,e.status,e.version,e.phone,e.short_id AS "shortId",e.serial_number AS "serialNumber",e.owner_name AS "ownerName",
                coalesce(e.accessories,'[]') AS accessories,
                ${archiveColumn} AS "archivedAt",
                e.model_ai AS "modelAi",e.description_ai AS "descriptionAi"
         FROM equipment e WHERE e.workspace_id=? AND e.id=? AND e.deleted_at IS NULL`,
      )
      .bind(user.workspaceId, id)
      .first<Row>();
    assert(row, 404, 'Qurilma topilmadi');
    // Archived devices are read-only (same rule as updateEquipment): restore the
    // record into the active list before merging an AI draft into it.
    assert(
      !row.archivedAt,
      409,
      'Arxivlangan qurilmani avval arxivdan chiqaring.',
      'EQUIPMENT_ARCHIVED',
    );
    const modelAi = emptyToNull(row.modelAi as string | null),
      descriptionAi = emptyToNull(row.descriptionAi as string | null);
    assert(
      modelAi || descriptionAi,
      409,
      'AI taklifi topilmadi. Avval MCP orqali ma’lumot yozilsin.',
      'AI_DRAFT_EMPTY',
    );
    const currentName = row.name as string,
      currentIssue = (row.issue as string) ?? '';
    // The device name (model) is written by the AI suggestion; the issue text is
    // the customer's own complaint, so AI text only fills it when it is empty.
    const name = modelAi ?? currentName,
      issue = descriptionAi && !currentIssue.trim() ? descriptionAi : currentIssue,
      applied = { name: name !== currentName, issue: issue !== currentIssue };
    const now = iso(),
      version = Number(row.version),
      accessories = parseAccessories(row.accessories);
    const before: Record<string, unknown> = {},
      after: Record<string, unknown> = {};
    if (applied.name) {
      before.name = currentName;
      after.name = name;
    }
    if (applied.issue) {
      before.issue = currentIssue;
      after.issue = issue;
    }
    const [updated] = await this.db.batch<{ id: string }>([
      this.db
        .prepare(
          `UPDATE equipment SET name=?,issue=?,search_text=?,ai_status='approved',ai_updated_at=?${attributionOn === 'on' ? `,ai_reviewer_id=?,ai_reviewer_name=?,ai_reviewer_phone=?` : ''},version=version+1,updated_at=?
           WHERE workspace_id=? AND id=? AND deleted_at IS NULL AND version=? RETURNING id`,
        )
        .bind(
          name,
          issue,
          searchText(
            name,
            row.serialNumber as string,
            row.ownerName as string,
            row.phone as string,
            row.shortId as string,
            accessories,
          ),
          now,
          ...(attributionOn === 'on' ? [user.id, user.fullName, user.phone] : []),
          now,
          user.workspaceId,
          id,
          version,
        ),
      this.db
        .prepare(
          `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
           SELECT ?,?,?,?,?,'updated',?,?,?,?
           WHERE EXISTS(SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?)`,
        )
        .bind(
          crypto.randomUUID(),
          user.workspaceId,
          id,
          user.id,
          user.fullName,
          row.status as string,
          row.status as string,
          JSON.stringify({ before, after, ai: { status: 'approved', applied }, source: meta?.source ?? 'web' }),
          now,
          user.workspaceId,
          id,
          version + 1,
        ),
      ...(audit
        ? [this.aiAuditStatement(user.workspaceId, id, 'approved', now, AI_SOURCE_WEB, { actor: user }, version + 1)]
        : []),
    ]);
    assert(
      updated.results.length === 1,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    const equipment = await this.getEquipment(user.workspaceId, id, { includeArchived: true });
    assert(equipment, 404, 'Qurilma topilmadi');
    return { equipment, applied };
  }

  /** Discard a draft; nothing in the real record changes. */
  async rejectEquipmentAi(user: User, id: string, _meta?: AuditMeta): Promise<Equipment> {
    assert(user.role === 'admin', 403, 'AI taklifini faqat administrator rad eta oladi.', 'FORBIDDEN');
    const [ai, attributionOn, audit] = await Promise.all([
      this.aiColumn(),
      this.aiAttribution(),
      this.aiAudit(),
    ]);
    assert(
      ai === 'on',
      503,
      'AI maydonlari uchun avval D1 migratsiyasini qo‘llang (0020).',
      'AI_MIGRATION_REQUIRED',
    );
    const now = iso();
    const statements = [
      this.db
        .prepare(
          `UPDATE equipment SET ai_status='rejected',ai_updated_at=?${attributionOn === 'on' ? `,ai_reviewer_id=?,ai_reviewer_name=?,ai_reviewer_phone=?` : ''}
           WHERE workspace_id=? AND id=? AND deleted_at IS NULL RETURNING id`,
        )
        .bind(
          now,
          ...(attributionOn === 'on' ? [user.id, user.fullName, user.phone] : []),
          user.workspaceId,
          id,
        ),
    ];
    if (audit)
      statements.push(this.aiAuditStatement(user.workspaceId, id, 'rejected', now, AI_SOURCE_WEB, { actor: user }));
    const results = await this.db.batch<{ id: string }>(statements);
    assert(results[0]?.results.length === 1, 404, 'Qurilma topilmadi');
    const equipment = await this.getEquipment(user.workspaceId, id, { includeArchived: true });
    assert(equipment, 404, 'Qurilma topilmadi');
    return equipment;
  }

  async deleteEquipment(user: User, id: string, _meta?: AuditMeta) {
    const current = await this.db
      .prepare(
        'SELECT id,photo_id AS "photoId",receipt_id AS "receiptId" FROM equipment WHERE workspace_id=? AND id=?',
      )
      .bind(user.workspaceId, id)
      .first<{ id: string; photoId: string | null; receiptId: string | null }>();
    assert(current, 404, 'Qurilma topilmadi');
    const galleryRows = await this.db
      .prepare(
        'SELECT upload_id AS id FROM equipment_images WHERE workspace_id=? AND equipment_id=?',
      )
      .bind(user.workspaceId, id)
      .all<{ id: string }>();
    const uploadIds = [
      ...new Set(
        [current.photoId, current.receiptId, ...galleryRows.results.map((r) => r.id)].filter(
          (v): v is string => !!v,
        ),
      ),
    ];
    const full = await this.fullAccess();
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare('DELETE FROM equipment_images WHERE workspace_id=? AND equipment_id=?')
        .bind(user.workspaceId, id),
      this.db
        .prepare('DELETE FROM repair_logs WHERE workspace_id=? AND equipment_id=?')
        .bind(user.workspaceId, id),
      ...(full
        ? [
            this.db
              .prepare('DELETE FROM repair_entries WHERE workspace_id=? AND equipment_id=?')
              .bind(user.workspaceId, id),
          ]
        : []),
      this.db
        .prepare('DELETE FROM equipment WHERE workspace_id=? AND id=? RETURNING id')
        .bind(user.workspaceId, id),
    ];
    const equipmentIndex = statements.length - 1;
    for (const uploadId of uploadIds) {
      statements.push(
        this.db
          .prepare(
            `DELETE FROM uploads WHERE workspace_id=? AND id=?
             AND NOT EXISTS (SELECT 1 FROM equipment WHERE workspace_id=? AND (photo_id=? OR receipt_id=?))
             AND NOT EXISTS (SELECT 1 FROM equipment_images WHERE workspace_id=? AND upload_id=?)
             AND NOT EXISTS (SELECT 1 FROM users WHERE workspace_id=? AND avatar_id=?)
             AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id=? AND logo_id=?)`,
          )
          .bind(
            user.workspaceId,
            uploadId,
            user.workspaceId,
            uploadId,
            uploadId,
            user.workspaceId,
            uploadId,
            user.workspaceId,
            uploadId,
            user.workspaceId,
            uploadId,
          ),
      );
    }
    const results = await this.db.batch<{ id: string }>(statements);
    assert(results[equipmentIndex]?.results.length, 404, 'Qurilma topilmadi');
    if (uploadIds.length) {
      const { r2Uploads } = await import('./env');
      const { r2Key } = await import('./image-store');
      const bucket = r2Uploads();
      if (bucket) {
        await Promise.all(
          uploadIds.map((uploadId) =>
            bucket.delete(r2Key(user.workspaceId, uploadId)).catch(() => undefined),
          ),
        );
      }
    }
  }

  async organizations(workspaceId: string, query = '') {
    const archiveColumn = await this.archiveColumn();
    const rows = await withOrganizationDistrict((district) =>
      this.db
        .prepare(
          `SELECT o.id,o.name,${district} AS "districtId",COUNT(e.id) AS "equipmentCount"
           FROM organizations o JOIN equipment e ON e.organization_id=o.id AND e.workspace_id=o.workspace_id AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL
           WHERE o.workspace_id=? AND (${organizationSearchName} LIKE ? ESCAPE '\\' OR ${organizationSearchName} LIKE ? ESCAPE '\\')
           GROUP BY o.id,o.name ORDER BY COUNT(e.id) DESC,o.name LIMIT 100`,
        )
        .bind(workspaceId, like(query.trim().toLowerCase()), like(normalizeOrganizationName(query)))
        .all<Organization>(),
    );
    return rows.results.map((r) => ({ ...r, equipmentCount: Number(r.equipmentCount) }));
  }

  async updateOrganization(workspaceId: string, id: string, input: OrganizationUpdate) {
    const name = input.name.trim(),
      districtId = input.districtId;
    const key = organizationLookupKey(name, districtId);
    const result = await withOrganizationDistrict((district) => {
      // UPDATE RETURNING uses the unqualified column name (not the FROM alias).
      const supported = district !== 'NULL';
      if (!supported && districtId) throw unavailableDistrictDirectory();
      const writeDistrict = supported && districtId !== undefined;
      const keepDistrict = supported && districtId === undefined;
      const lookupKey = keepDistrict
        ? 'CASE WHEN district_id IS NULL THEN ? ELSE district_id || char(31) || ? END'
        : '?';
      // Set the district and its unique key atomically. The organization ID,
      // and therefore all of its equipment links, stays the same.
      return this.db
        .prepare(
          `UPDATE organizations SET name=?,normalized_name=${lookupKey},updated_at=?${writeDistrict ? ',district_id=?' : ''}
           WHERE workspace_id=? AND id=? RETURNING id,name,${supported ? 'district_id' : 'NULL'} AS "districtId"`,
        )
        .bind(
          name,
          key,
          ...(keepDistrict ? [normalizeOrganizationName(name)] : []),
          iso(),
          ...(writeDistrict ? [districtId] : []),
          workspaceId,
          id,
        )
        .first<OrganizationChoice>();
    }).catch((error: unknown) => {
      if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message))
        throw new AppError(
          409,
          'Bu nomdagi tashkilot tanlangan hududda mavjud',
          'ORGANIZATION_EXISTS',
        );
      throw districtWriteError(error, districtId);
    });
    assert(result, 404, 'Tashkilot topilmadi');
    return result;
  }

  async organizationDirectory(workspaceId: string): Promise<OrganizationDirectory> {
    const [reference, saved] = await Promise.all([
      this.db
        .prepare(
          `SELECT d.id AS "districtId",d.name AS "districtName",i.id AS "institutionId",i.name AS "institutionName"
           FROM service_districts d LEFT JOIN service_institutions i ON i.district_id=d.id
           ORDER BY d.position,i.position`,
        )
        .all<{
          districtId: string;
          districtName: string;
          institutionId: string | null;
          institutionName: string | null;
        }>()
        .then(({ results }) => results)
        .catch((error: unknown) => {
          if (
            error instanceof Error &&
            /\bno such table:\s*(?:main\.)?service_(?:districts|institutions)\b/i.test(
              error.message,
            )
          )
            return [];
          throw error;
        }),
      // Unlike the management cards, the picker must include names with no
      // active equipment and cannot drop names beyond the first 100 rows.
      withOrganizationDistrict((district) =>
        this.db
          .prepare(
            `SELECT o.id,o.name,${district} AS "districtId" FROM organizations o WHERE o.workspace_id=? ORDER BY o.name COLLATE NOCASE,o.id`,
          )
          .bind(workspaceId)
          .all<OrganizationChoice>(),
      ),
    ]);
    const districts = new Map<string, ServiceDistrict>();
    const institutions: InstitutionReference[] = [];
    for (const row of reference) {
      if (!districts.has(row.districtId))
        districts.set(row.districtId, { id: row.districtId, name: row.districtName });
      if (row.institutionId && row.institutionName)
        institutions.push({
          id: row.institutionId,
          districtId: row.districtId,
          name: row.institutionName,
        });
    }
    return { districts: [...districts.values()], institutions, saved: saved.results };
  }

  async equipmentCatalog(): Promise<EquipmentReference[]> {
    try {
      const { results } = await this.db
        .prepare(
          `SELECT id,name_uz AS nameUz,name_ru AS nameRu,name_en AS nameEn,aliases
           FROM equipment_catalog ORDER BY id`,
        )
        .all<Omit<EquipmentReference, 'aliases'> & { aliases: string }>();
      return results.map((row) => {
        const aliases: unknown[] = JSON.parse(row.aliases);
        return { ...row, aliases: aliases.filter((alias) => typeof alias === 'string') };
      });
    } catch (error) {
      // A code deploy can arrive before migration 0012. Keep the signed-in app
      // usable and show the empty-catalog notice until D1 has been migrated.
      if (
        error instanceof Error &&
        /\bno such table:\s*(?:main\.)?equipment_catalog\b/i.test(error.message)
      )
        return [];
      throw error;
    }
  }

  async spareParts(workspaceId: string) {
    const full = await this.fullAccess();
    const rows = await this.db
      .prepare(
        `SELECT id,name,usage_count AS "usageCount"${full ? ',stock_quantity AS "stockQuantity",unit_price AS "price"' : ',NULL AS "stockQuantity",NULL AS "price"'} FROM spare_parts
         WHERE workspace_id=? ORDER BY usage_count DESC,name COLLATE NOCASE LIMIT ?`,
      )
      .bind(workspaceId, MAX_SPARE_PARTS)
      .all<SparePart>();
    return rows.results.map((row) => ({
      ...row,
      usageCount: Number(row.usageCount),
      stockQuantity:
        row.stockQuantity === null || row.stockQuantity === undefined
          ? null
          : Number(row.stockQuantity),
      price: row.price === null || row.price === undefined ? null : Number(row.price),
    }));
  }

  async rememberSpareParts(workspaceId: string, names: string[]) {
    const fresh = newSpareParts(names);
    if (!fresh.length) return this.spareParts(workspaceId);
    const now = iso();
    const upsert = this.db.prepare(
      `INSERT INTO spare_parts(id,workspace_id,name,normalized_name,usage_count,created_at,updated_at)
       VALUES(?,?,?,?,1,?,?)
       ON CONFLICT(workspace_id,normalized_name) DO UPDATE SET
         usage_count=spare_parts.usage_count+1,
         updated_at=excluded.updated_at`,
    );
    await this.db.batch(
      fresh.map((name) =>
        upsert.bind(crypto.randomUUID(), workspaceId, name, normalizeSearch(name), now, now),
      ),
    );
    return this.spareParts(workspaceId);
  }

  async deleteSparePart(workspaceId: string, id: string) {
    const row = await this.db
      .prepare('DELETE FROM spare_parts WHERE workspace_id=? AND id=? RETURNING id')
      .bind(workspaceId, id)
      .first<{ id: string }>();
    assert(row, 404, 'Ehtiyot qism topilmadi');
  }

  async updateSparePart(
    workspaceId: string,
    id: string,
    input: { name?: string; stockQuantity?: number | null; price?: number | null },
  ) {
    assert(
      await this.fullAccess(),
      503,
      'Ehtiyot qism qoldig‘i uchun avval D1 migratsiyasini qo‘llang (0022).',
      'STOCK_MIGRATION_REQUIRED',
    );
    const current = await this.db
      .prepare('SELECT id,name FROM spare_parts WHERE workspace_id=? AND id=?')
      .bind(workspaceId, id)
      .first<{ id: string; name: string }>();
    assert(current, 404, 'Ehtiyot qism topilmadi');
    const assignments: string[] = ['updated_at=?'];
    const values: unknown[] = [iso()];
    if (input.name !== undefined) {
      assignments.push('name=?', 'normalized_name=?');
      values.push(input.name, normalizeSearch(input.name));
    }
    if (input.stockQuantity !== undefined) {
      assignments.push('stock_quantity=?');
      values.push(input.stockQuantity);
    }
    if (input.price !== undefined) {
      assignments.push('unit_price=?');
      values.push(input.price);
    }
    values.push(workspaceId, id);
    try {
      await this.db
        .prepare(`UPDATE spare_parts SET ${assignments.join(',')} WHERE workspace_id=? AND id=?`)
        .bind(...values)
        .run();
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message))
        throw new AppError(409, 'Bu nomdagi ehtiyot qism mavjud', 'DUPLICATE');
      throw error;
    }
    const all = await this.spareParts(workspaceId);
    const updated = all.find((part) => part.id === id);
    assert(updated, 404, 'Ehtiyot qism topilmadi');
    return updated;
  }

  async consumeSpareParts(workspaceId: string, parts: RepairPartUse[]) {
    const results: SparePartConsumption[] = [];
    if (!parts.length) return results;
    if (!(await this.fullAccess()))
      return parts.map((part) => ({
        name: part.name,
        requested: part.quantity,
        before: null,
        after: null,
        tracked: false,
      }));
    for (const part of parts) {
      const key = normalizeSearch(part.name);
      const row = await this.db
        .prepare(
          'SELECT stock_quantity AS "stockQuantity" FROM spare_parts WHERE workspace_id=? AND normalized_name=?',
        )
        .bind(workspaceId, key)
        .first<{ stockQuantity: number | null }>();
      if (!row) {
        // Unknown part: remember it as a suggestion so the next intake offers
        // it, but there is no stock row to decrement.
        await this.rememberSpareParts(workspaceId, [part.name]).catch(() => undefined);
        results.push({ name: part.name, requested: part.quantity, before: null, after: null, tracked: false });
        continue;
      }
      const before = row.stockQuantity === null ? null : Number(row.stockQuantity);
      if (before === null) {
        results.push({ name: part.name, requested: part.quantity, before: null, after: null, tracked: false });
        continue;
      }
      const after = Math.max(before - part.quantity, 0);
      await this.db
        .prepare(
          'UPDATE spare_parts SET stock_quantity=?,updated_at=? WHERE workspace_id=? AND normalized_name=?',
        )
        .bind(after, iso(), workspaceId, key)
        .run();
      results.push({ name: part.name, requested: part.quantity, before, after, tracked: true });
    }
    return results;
  }

  async recordAudit(workspaceId: string, entry: AuditEntryInput) {
    if (!(await this.fullAccess())) return;
    await this.db
      .prepare(
        `INSERT INTO audit_log(id,workspace_id,actor_id,actor_name,actor_role,source,client_id,client_name,action,entity_type,entity_id,summary,before_value,after_value,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        crypto.randomUUID(),
        workspaceId,
        entry.actorId,
        entry.actorName,
        entry.actorRole ?? null,
        entry.source,
        entry.clientId ?? null,
        entry.clientName ?? null,
        entry.action,
        entry.entityType,
        entry.entityId ?? null,
        (entry.summary ?? '').slice(0, 500),
        JSON.stringify(entry.before ?? {}),
        JSON.stringify(entry.after ?? {}),
        iso(),
      )
      .run();
  }

  async listAudit(workspaceId: string, query: AuditQuery) {
    assert(
      await this.fullAccess(),
      503,
      'Audit jurnali uchun avval D1 migratsiyasini qo‘llang (0022).',
      'AUDIT_MIGRATION_REQUIRED',
    );
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const params: unknown[] = [workspaceId];
    let where = ' WHERE workspace_id=?';
    const filter = (column: string, value: string | undefined) => {
      if (value) {
        where += ` AND ${column}=?`;
        params.push(value);
      }
    };
    filter('entity_type', query.entityType);
    filter('entity_id', query.entityId);
    filter('actor_id', query.actorId);
    filter('source', query.source);
    filter('action', query.action);
    const countRow = await this.db
      .prepare('SELECT COUNT(*) AS total FROM audit_log' + where)
      .bind(...params)
      .first<{ total: number }>();
    const rows = await this.db
      .prepare(
        `SELECT id,workspace_id AS "workspaceId",actor_id AS "actorId",actor_name AS "actorName",actor_role AS "actorRole",source,client_id AS "clientId",client_name AS "clientName",action,entity_type AS "entityType",entity_id AS "entityId",summary,before_value AS "beforeValue",after_value AS "afterValue",created_at AS "createdAt"
         FROM audit_log${where} ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, (page - 1) * pageSize)
      .all<Row>();
    return {
      items: rows.results.map(auditEntry),
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async createRepairEntry(workspaceId: string, equipmentId: string, input: RepairEntryInput) {
    assert(
      await this.fullAccess(),
      503,
      'Ta’mir yozuvlari uchun avval D1 migratsiyasini qo‘llang (0022).',
      'REPAIR_ENTRY_MIGRATION_REQUIRED',
    );
    const equipment = await this.db
      .prepare('SELECT id FROM equipment WHERE workspace_id=? AND id=? AND deleted_at IS NULL')
      .bind(workspaceId, equipmentId)
      .first<{ id: string }>();
    assert(equipment, 404, 'Qurilma topilmadi');
    const entry: RepairEntry = {
      id: crypto.randomUUID(),
      equipmentId,
      actorId: input.actor.id,
      actorName: input.actor.fullName,
      actorPhone: input.actor.phone,
      source: input.source,
      clientId: input.clientId ?? null,
      clientName: input.clientName ?? null,
      fixed: input.fixed.slice(0, 2000),
      notes: input.notes.slice(0, 2000),
      parts: input.parts,
      outcome: input.outcome,
      createdAt: iso(),
    };
    await this.db
      .prepare(
        `INSERT INTO repair_entries(id,workspace_id,equipment_id,actor_id,actor_name,actor_phone,source,client_id,client_name,fixed,notes,parts,outcome,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        entry.id,
        workspaceId,
        equipmentId,
        entry.actorId,
        entry.actorName,
        entry.actorPhone,
        entry.source,
        entry.clientId,
        entry.clientName,
        entry.fixed,
        entry.notes,
        JSON.stringify(entry.parts),
        entry.outcome,
        entry.createdAt,
      )
      .run();
    return entry;
  }

  async listRepairEntries(workspaceId: string, equipmentId: string) {
    if (!(await this.fullAccess())) return [];
    const rows = await this.db
      .prepare(
        `SELECT id,equipment_id AS "equipmentId",actor_id AS "actorId",actor_name AS "actorName",actor_phone AS "actorPhone",source,client_id AS "clientId",client_name AS "clientName",fixed,notes,parts,outcome,created_at AS "createdAt"
         FROM repair_entries WHERE workspace_id=? AND equipment_id=? ORDER BY created_at DESC,rowid DESC`,
      )
      .bind(workspaceId, equipmentId)
      .all<Row>();
    return rows.results.map(repairEntryRow);
  }

  async phoneSuggestions(workspaceId: string, query: string) {
    const archiveColumn = await this.archiveColumn();
    const rows = await this.db
      .prepare(
        `SELECT DISTINCT phone FROM equipment e WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND e.phone LIKE ? ESCAPE '\\' ORDER BY e.phone LIMIT 8`,
      )
      .bind(workspaceId, like(query.replace(/[^\d+]/g, '')))
      .all<{ phone: string }>();
    return rows.results.map((r) => r.phone);
  }

  async equipmentStatistics(
    workspaceId: string,
    filter: StatisticsFilter,
  ): Promise<EquipmentStatistics> {
    const archiveColumn = await this.archiveColumn();
    const params: unknown[] = [workspaceId];
    let scope = ` FROM equipment e
      LEFT JOIN organizations o ON o.workspace_id=e.workspace_id AND o.id=e.organization_id
      WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL`;
    if (filter.range) {
      scope += ' AND e.created_at>=? AND e.created_at<?';
      params.push(filter.range.from, filter.range.to);
    }
    const pageSize = STATISTICS_NAME_PAGE_SIZE;
    return withOrganizationDistrict(async (district) => {
      const namesScope = filter.districtId === undefined ? scope : scope + ` AND ${district} IS ?`;
      const nameParams = filter.districtId === undefined ? params : [...params, filter.districtId];
      const [groups, names] = await Promise.all([
        this.db
          .prepare(
            `SELECT ${district} AS "districtId",e.status,e.kind,COUNT(*) AS count${scope}
                    GROUP BY ${district},e.status,e.kind`,
          )
          .bind(...params)
          .all<EquipmentStatisticsGroup>(),
        this.db
          .prepare(
            `WITH names AS (SELECT e.name,COUNT(*) AS count${namesScope} GROUP BY e.name),
                    page AS (SELECT name,count FROM names ORDER BY count DESC,name COLLATE NOCASE,name LIMIT ? OFFSET ?)
                    SELECT page.name,page.count,totals.total
                    FROM (SELECT COUNT(*) AS total FROM names) totals LEFT JOIN page ON 1=1
                    ORDER BY page.count DESC,page.name COLLATE NOCASE,page.name`,
          )
          .bind(...nameParams, pageSize, (filter.page - 1) * pageSize)
          .all<{ name: string | null; count: number | null; total: number }>(),
      ]);
      return {
        checkedAt: iso(),
        groups: groups.results,
        names: {
          items: names.results.flatMap(({ name, count }) =>
            name !== null && count !== null ? [{ name, count }] : [],
          ),
          total: names.results[0]?.total ?? 0,
          page: filter.page,
          pageSize,
        },
      };
    });
  }

  async topicDistricts(user: User): Promise<TopicDistrict[]> {
    const archiveColumn = await this.archiveColumn();
    const [districts, counts] = await Promise.all([
      this.db
        .prepare('SELECT id,name FROM service_districts ORDER BY name,id')
        .all<ServiceDistrict>(),
      this.db
        .prepare(
          `SELECT o.district_id AS id,COUNT(*) AS equipmentCount,
         COUNT(DISTINCT e.organization_id)+MAX(e.organization_id IS NULL) AS organizationCount,
         SUM(e.status='repairing') AS activeCount,
         SUM(coalesce(r.version,0)<e.version) AS unreadCount
         ${topicFrom} WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL GROUP BY o.district_id`,
        )
        .bind(user.id, user.workspaceId)
        .all<Omit<TopicDistrict, 'name'>>(),
    ]);
    const byId = new Map(counts.results.map(({ id, ...rest }) => [id, rest]));
    return [...districts.results, { id: null, name: TOPICS_UNASSIGNED_NAME }].map((area) => ({
      ...area,
      organizationCount: 0,
      equipmentCount: 0,
      activeCount: 0,
      unreadCount: 0,
      ...byId.get(area.id),
    }));
  }

  async topicOrganizations(
    user: User,
    districtId: string | null,
    page: number,
    query: string,
  ): Promise<TopicOrganizationPage> {
    const archiveColumn = await this.archiveColumn();
    const word = normalizeOrganizationName(query);
    const search = word
      ? ` AND (coalesce(${organizationSearchName},?) LIKE ? ESCAPE '\\' OR lower(o.name) LIKE ? ESCAPE '\\')`
      : '';
    const rows = await this.db
      .prepare(
        `SELECT e.organization_id AS id,coalesce(o.name,?) AS name,COUNT(*) AS equipmentCount,
       SUM(coalesce(r.version,0)<e.version) AS unreadCount,MAX(e.updated_at) AS latestAt
       ${topicFrom} WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND o.district_id IS ?${search}
       GROUP BY e.organization_id,o.name ORDER BY latestAt DESC,id ASC LIMIT ? OFFSET ?`,
      )
      .bind(
        TOPICS_NO_ORGANIZATION_NAME,
        user.id,
        user.workspaceId,
        districtId,
        ...(word
          ? [
              normalizeOrganizationName(TOPICS_NO_ORGANIZATION_NAME),
              like(word),
              like(query.toLowerCase()),
            ]
          : []),
        TOPIC_GROUP_PAGE_SIZE + 1,
        (page - 1) * TOPIC_GROUP_PAGE_SIZE,
      )
      .all<TopicOrganization>();
    return {
      items: rows.results.slice(0, TOPIC_GROUP_PAGE_SIZE),
      nextPage: rows.results.length > TOPIC_GROUP_PAGE_SIZE ? page + 1 : null,
    };
  }

  async topicMessages(
    user: User,
    { scope, before, search, status, contract, limit }: TopicMessageQuery,
  ): Promise<TopicMessagePage> {
    const [archiveColumn, ai, attribution] = await Promise.all([
      this.archiveColumn(),
      this.aiColumn(),
      this.aiAttribution(),
    ]);
    const args: unknown[] = [user.id, user.workspaceId];
    let filter = '';
    if (scope) {
      filter += ' AND o.district_id IS ?';
      args.push(scope.districtId);
      if (scope.organizationId !== undefined) {
        filter += ' AND e.organization_id IS ?';
        args.push(scope.organizationId);
      }
    }
    if (status) {
      filter += ' AND e.status=?';
      args.push(status);
    }
    if (contract)
      filter += contract === 'issued' ? ' AND c.issued_at IS NOT NULL' : ' AND c.issued_at IS NULL';
    if (before) {
      filter += ' AND e.order_no < CAST(? AS INTEGER)';
      args.push(before);
    }
    const word = normalizeSearch(search);
    if (word) {
      filter += ` AND (e.search_text LIKE ? ESCAPE '\\' OR ${orderSql} LIKE ? ESCAPE '\\')`;
      args.push(like(word), like(word));
    }
    const rows = await this.db
      .prepare(
        `SELECT e.id,e.name,e.serial_number AS serialNumber,e.version,${orderSql} AS orderNumber,e.status,substr(e.issue,1,${TOPICS_PREVIEW_TEXT_LIMIT}) AS issue,
       substr(e.repair_note,1,${TOPICS_PREVIEW_TEXT_LIMIT}) AS repairNote, e.created_at AS createdAt,e.updated_at AS updatedAt,
       e.organization_id AS organizationId,o.district_id AS districtId,coalesce(o.name,'') AS organizationName,
       coalesce(p.path,p.url) AS photoUrl,coalesce(h.path,h.url) AS receiptUrl,
       e.returned_at AS returnedAt,coalesce(r.version,0)<e.version AS unread,
       c.issued_at AS contractIssuedAt,substr(c.note,1,${TOPICS_PREVIEW_TEXT_LIMIT}) AS contractNote,${aiSelect(ai, attribution)}
       ${topicFrom} LEFT JOIN topic_contracts c ON c.workspace_id=e.workspace_id AND c.equipment_id=e.id
       LEFT JOIN uploads p ON p.id=e.photo_id AND p.workspace_id=e.workspace_id
       LEFT JOIN uploads h ON h.id=e.receipt_id AND h.workspace_id=e.workspace_id
       WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL${filter} ORDER BY e.order_no DESC LIMIT ?`,
      )
      .bind(...args, limit + 1)
      .all<Row>();
    const items = rows.results.slice(0, limit).map((row) => {
      const { unread, contractIssuedAt, contractNote, ...message } = row;
      const issuedAt = contractIssuedAt as string | null;
      return {
        ...message,
        unread: !!unread,
        contract: issuedAt
          ? { issuedAt, note: (contractNote as string | null) ?? '' }
          : null,
      } as unknown as TopicMessage;
    });
    return {
      items,
      before: rows.results.length > limit ? (items.at(-1)?.orderNumber ?? null) : null,
    };
  }

  async getTopicContract(workspaceId: string, equipmentId: string) {
    const [archiveColumn, audit] = await Promise.all([this.archiveColumn(), this.contractAudit()]);
    const attribution = audit
      ? `,issued_by_id AS "issuedById",issued_by_name AS "issuedByName",issued_by_phone AS "issuedByPhone",updated_by_id AS "updatedById",updated_by_name AS "updatedByName",updated_at AS "updatedAt"`
      : `,NULL AS "issuedById",NULL AS "issuedByName",NULL AS "issuedByPhone",NULL AS "updatedById",NULL AS "updatedByName",NULL AS "updatedAt"`;
    return this.db
      .prepare(
        `SELECT issued_at AS issuedAt,note${attribution} FROM topic_contracts
       WHERE workspace_id=? AND equipment_id=? AND issued_at IS NOT NULL
         AND EXISTS (SELECT 1 FROM equipment e WHERE e.workspace_id=topic_contracts.workspace_id AND e.id=topic_contracts.equipment_id AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL)`,
      )
      .bind(workspaceId, equipmentId)
      .first<Row>()
      .then(contractResult);
  }

  async saveTopicContract(
    workspaceId: string,
    equipmentId: string,
    input: { issued: boolean; note?: string; correct?: boolean },
    actor?: User,
    _meta?: AuditMeta,
  ) {
    assert(
      !actor || actor.role === 'admin',
      403,
      'Shartnoma berish yoki tuzatish faqat administrator uchun.',
      'FORBIDDEN',
    );
    const [archiveColumn, audit] = await Promise.all([this.archiveColumn(), this.contractAudit()]);
    const now = iso();
    const correct = input.correct ? 1 : 0;
    const saved = audit
      ? await this.db
          .prepare(
            `INSERT INTO topic_contracts(workspace_id,equipment_id,issued_at,note,issued_by_id,issued_by_name,issued_by_phone,updated_by_id,updated_by_name,updated_at)
             SELECT e.workspace_id,e.id,?,?,?,?,?,?,?,? FROM equipment e
             WHERE e.workspace_id=? AND e.id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL
             ON CONFLICT(workspace_id,equipment_id) DO UPDATE SET
               issued_at=CASE WHEN excluded.issued_at IS NULL THEN NULL WHEN ?=1 OR topic_contracts.issued_at IS NULL THEN excluded.issued_at ELSE topic_contracts.issued_at END,
               note=excluded.note,
               issued_by_id=CASE WHEN excluded.issued_at IS NULL THEN NULL WHEN ?=1 OR topic_contracts.issued_at IS NULL THEN excluded.issued_by_id ELSE topic_contracts.issued_by_id END,
               issued_by_name=CASE WHEN excluded.issued_at IS NULL THEN NULL WHEN ?=1 OR topic_contracts.issued_at IS NULL THEN excluded.issued_by_name ELSE topic_contracts.issued_by_name END,
               issued_by_phone=CASE WHEN excluded.issued_at IS NULL THEN NULL WHEN ?=1 OR topic_contracts.issued_at IS NULL THEN excluded.issued_by_phone ELSE topic_contracts.issued_by_phone END,
               updated_by_id=coalesce(excluded.updated_by_id,topic_contracts.updated_by_id),updated_by_name=coalesce(excluded.updated_by_name,topic_contracts.updated_by_name),updated_at=coalesce(excluded.updated_at,topic_contracts.updated_at)
             RETURNING issued_at AS issuedAt,note,issued_by_id AS "issuedById",issued_by_name AS "issuedByName",issued_by_phone AS "issuedByPhone",updated_by_id AS "updatedById",updated_by_name AS "updatedByName",updated_at AS "updatedAt"`,
          )
          .bind(
            input.issued ? now : null,
            input.issued ? (input.note ?? '') : '',
            input.issued ? (actor?.id ?? null) : null,
            input.issued ? (actor?.fullName ?? null) : null,
            input.issued ? (actor?.phone ?? null) : null,
            actor?.id ?? null,
            actor?.fullName ?? null,
            actor || input.correct ? now : null,
            workspaceId,
            equipmentId,
            correct,
            correct,
            correct,
            correct,
          )
          .first<Row>()
      : await this.db
          .prepare(
            `INSERT INTO topic_contracts(workspace_id,equipment_id,issued_at,note)
             SELECT e.workspace_id,e.id,?,? FROM equipment e WHERE e.workspace_id=? AND e.id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL
             ON CONFLICT(workspace_id,equipment_id) DO UPDATE SET
               issued_at=CASE WHEN excluded.issued_at IS NULL THEN NULL WHEN ?=1 OR topic_contracts.issued_at IS NULL THEN excluded.issued_at ELSE topic_contracts.issued_at END,
               note=excluded.note
             RETURNING issued_at AS issuedAt,note`,
          )
          .bind(
            input.issued ? now : null,
            input.issued ? (input.note ?? '') : '',
            workspaceId,
            equipmentId,
            correct,
          )
          .first<Row>();
    assert(saved, 404, 'Qurilma topilmadi', 'NOT_FOUND');
    return contractResult(saved);
  }

  async markTopicRead(user: User, equipmentId: string, version: number) {
    const archiveColumn = await this.archiveColumn();
    await this.db
      .prepare(
        `INSERT INTO topic_reads(workspace_id,user_id,equipment_id,version)
       SELECT e.workspace_id,?,e.id,min(?,e.version) FROM equipment e WHERE e.workspace_id=? AND e.id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL
       ON CONFLICT(workspace_id,user_id,equipment_id) DO UPDATE SET version=excluded.version
       WHERE excluded.version>topic_reads.version`,
      )
      .bind(user.id, version, user.workspaceId, equipmentId)
      .run();
  }

  async markTopicScopeRead(user: User, scope: TopicScope, through: string) {
    const archiveColumn = await this.archiveColumn();
    // One set-based upsert for the entire thread, including unopened pages.
    // Never touch another member's receipts or revisions newer than the cutoff.
    const result = await this.db
      .prepare(
        `INSERT INTO topic_reads(workspace_id,user_id,equipment_id,version)
         SELECT e.workspace_id,?,e.id,e.version ${topicFrom}
         WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL
           AND e.organization_id IS ? AND o.district_id IS ? AND e.updated_at<=?
           AND coalesce(r.version,0)<e.version
         ON CONFLICT(workspace_id,user_id,equipment_id) DO UPDATE SET version=excluded.version
         WHERE excluded.version>topic_reads.version`,
      )
      .bind(user.id, user.id, user.workspaceId, scope.organizationId, scope.districtId, through)
      .run();
    return result.meta.changes ?? 0;
  }

  async summary(workspaceId: string) {
    const archiveColumn = await this.archiveColumn();
    const month = dayStart(todayKey().slice(0, 8) + '01');
    const totals = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status='repairing' THEN 1 ELSE 0 END) AS repairing,
          SUM(CASE WHEN status='ready' THEN 1 ELSE 0 END) AS ready,
          SUM(CASE WHEN status='unrepaired' THEN 1 ELSE 0 END) AS unrepaired,
          SUM(CASE WHEN status='returned' THEN 1 ELSE 0 END) AS returned,
          SUM(CASE WHEN created_at>=? THEN 1 ELSE 0 END) AS "thisMonth"
         FROM equipment e WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL`,
      )
      .bind(month, workspaceId)
      .first<Record<string, number>>();
    const days = Array.from({ length: 7 }, (_, i) =>
      new Date(Date.now() + 5 * 3_600_000 - (6 - i) * 86_400_000).toISOString().slice(0, 10),
    );
    const since = dayStart(days[0]);
    const received = await this.db
      .prepare(
        `SELECT date(e.created_at,'+5 hours') AS day,COUNT(*) AS count FROM equipment e WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND e.created_at>=? GROUP BY day`,
      )
      .bind(workspaceId, since)
      .all<{ day: string; count: number }>();
    const returned = await this.db
      .prepare(
        `SELECT date(e.returned_at,'+5 hours') AS day,COUNT(*) AS count FROM equipment e WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND e.returned_at IS NOT NULL AND e.returned_at>=? GROUP BY day`,
      )
      .bind(workspaceId, since)
      .all<{ day: string; count: number }>();
    const receivedByDay = new Map(received.results.map((r) => [r.day, Number(r.count)]));
    const returnedByDay = new Map(returned.results.map((r) => [r.day, Number(r.count)]));
    const daily = days.map((date) => ({
      date,
      received: receivedByDay.get(date) ?? 0,
      returned: returnedByDay.get(date) ?? 0,
    }));
    return {
      total: Number(totals?.total ?? 0),
      repairing: Number(totals?.repairing ?? 0),
      ready: Number(totals?.ready ?? 0),
      unrepaired: Number(totals?.unrepaired ?? 0),
      returned: Number(totals?.returned ?? 0),
      thisMonth: Number(totals?.thisMonth ?? 0),
      daily,
      weekReceived: daily.reduce((sum, d) => sum + d.received, 0),
      weekReturned: daily.reduce((sum, d) => sum + d.returned, 0),
    } as Summary;
  }

  async activity(workspaceId: string) {
    const [archiveColumn, full] = await Promise.all([this.archiveColumn(), this.fullAccess()]);
    await this.purgeExpiredLogsStatement(workspaceId).run();
    const since = logCutoff();
    const rows = await this.db
      .prepare(
        logSelect(full) +
          ` WHERE l.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND l.created_at>=? ORDER BY l.created_at DESC,l.rowid DESC LIMIT 12`,
      )
      .bind(workspaceId, since)
      .all<Row>();
    return rows.results.map(repairLog);
  }

  async workers(workspaceId: string) {
    const rows = await this.db
      .prepare(
        userSelect + ' WHERE u.workspace_id=? AND u.deleted_at IS NULL ORDER BY u.created_at',
      )
      .bind(workspaceId)
      .all<Row>();
    return rows.results.map(user);
  }

  async createWorker(
    workspaceId: string,
    input: { fullName: string; phone: string; role: 'admin' | 'worker'; passwordHash: string },
  ) {
    const id = crypto.randomUUID(),
      now = iso();
    await this.db
      .prepare(
        'INSERT INTO users(id,workspace_id,full_name,phone,role,password_hash,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)',
      )
      .bind(id, workspaceId, input.fullName, input.phone, input.role, input.passwordHash, now, now)
      .run();
    return (await this.getUser(id))!;
  }

  async updateWorker(userRef: User, id: string, active: boolean) {
    assert(id !== userRef.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          'UPDATE users SET is_active=?,updated_at=? WHERE workspace_id=? AND id=? AND deleted_at IS NULL RETURNING id',
        )
        .bind(active ? 1 : 0, iso(), userRef.workspaceId, id),
    ];
    if (!active) statements.push(this.db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));
    const [updated] = await this.db.batch<{ id: string }>(statements);
    assert(updated.results.length, 404, 'Xodim topilmadi');
  }

  async resetWorkerPassword(userRef: User, id: string, passwordHash: string) {
    assert(id !== userRef.id, 400, 'O‘z parolini profil sozlamalarida o‘zgartiring');
    const target = await this.db
      .prepare(
        'SELECT role FROM users WHERE workspace_id=? AND id=? AND deleted_at IS NULL',
      )
      .bind(userRef.workspaceId, id)
      .first<{ role: string }>();
    assert(target, 404, 'Xodim topilmadi');
    assert(target.role === 'worker', 403, 'Faqat xodim parolini o‘zgartirish mumkin', 'FORBIDDEN');
    const [updated] = await this.db.batch<{ id: string }>([
      this.db
        .prepare(
          'UPDATE users SET password_hash=?,updated_at=? WHERE workspace_id=? AND id=? AND role=\'worker\' AND deleted_at IS NULL RETURNING id',
        )
        .bind(passwordHash, iso(), userRef.workspaceId, id),
      this.db
        .prepare(
          `DELETE FROM sessions WHERE user_id=? AND EXISTS(
             SELECT 1 FROM users WHERE id=? AND workspace_id=? AND role='worker'
             AND deleted_at IS NULL AND password_hash=?
           )`,
        )
        .bind(id, id, userRef.workspaceId, passwordHash),
    ]);
    assert(updated.results.length, 404, 'Xodim topilmadi');
  }

  async deleteWorker(userRef: User, id: string) {
    assert(id !== userRef.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    const target = await this.db
      .prepare(
        'SELECT id,full_name AS "fullName",role,is_active AS active,avatar_id AS "avatarId" FROM users WHERE workspace_id=? AND id=?',
      )
      .bind(userRef.workspaceId, id)
      .first<{
        id: string;
        fullName: string;
        role: string;
        active: number;
        avatarId: string | null;
      }>();
    assert(target, 404, 'Xodim topilmadi');
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          'UPDATE equipment SET created_by_name=coalesce(created_by_name,?),created_by=? WHERE workspace_id=? AND created_by=?',
        )
        .bind(target.fullName, userRef.id, userRef.workspaceId, id),
      this.db
        .prepare('UPDATE repair_logs SET actor_id=? WHERE workspace_id=? AND actor_id=?')
        .bind(userRef.id, userRef.workspaceId, id),
      this.db
        .prepare('UPDATE uploads SET owner_id=? WHERE workspace_id=? AND owner_id=?')
        .bind(userRef.id, userRef.workspaceId, id),
      this.db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
      this.db
        .prepare('DELETE FROM users WHERE workspace_id=? AND id=? RETURNING id')
        .bind(userRef.workspaceId, id),
    ];
    if (target.avatarId) {
      statements.push(
        this.db
          .prepare(
            `DELETE FROM uploads WHERE workspace_id=? AND id=?
             AND NOT EXISTS (SELECT 1 FROM equipment WHERE workspace_id=? AND (photo_id=? OR receipt_id=?))
             AND NOT EXISTS (SELECT 1 FROM equipment_images WHERE workspace_id=? AND upload_id=?)
             AND NOT EXISTS (SELECT 1 FROM users WHERE workspace_id=? AND avatar_id=?)
             AND NOT EXISTS (SELECT 1 FROM workspaces WHERE id=? AND logo_id=?)`,
          )
          .bind(
            userRef.workspaceId,
            target.avatarId,
            userRef.workspaceId,
            target.avatarId,
            target.avatarId,
            userRef.workspaceId,
            target.avatarId,
            userRef.workspaceId,
            target.avatarId,
            userRef.workspaceId,
            target.avatarId,
          ),
      );
    }
    const results = await this.db.batch<{ id: string }>(statements);
    assert(results[4]?.results.length, 404, 'Xodim topilmadi');
    if (target.avatarId) {
      const { r2Uploads } = await import('./env');
      const { r2Key } = await import('./image-store');
      await r2Uploads()
        ?.delete(r2Key(userRef.workspaceId, target.avatarId))
        .catch(() => undefined);
    }
  }

  async updateProfile(
    userRef: User,
    input: { fullName: string; phone: string; avatarId?: string | null },
  ) {
    await this.validUpload(userRef.workspaceId, input.avatarId, 'avatar');
    if (input.avatarId === undefined)
      await this.db
        .prepare('UPDATE users SET full_name=?,phone=?,updated_at=? WHERE workspace_id=? AND id=?')
        .bind(input.fullName, input.phone, iso(), userRef.workspaceId, userRef.id)
        .run();
    else
      await this.db
        .prepare(
          'UPDATE users SET full_name=?,phone=?,avatar_id=?,updated_at=? WHERE workspace_id=? AND id=?',
        )
        .bind(input.fullName, input.phone, input.avatarId, iso(), userRef.workspaceId, userRef.id)
        .run();
    return (await this.getUser(userRef.id))!;
  }

  async updatePassword(userId: string, passwordHash: string) {
    await this.db
      .prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?')
      .bind(passwordHash, iso(), userId)
      .run();
  }

  async saveUpload(upload: Upload) {
    await this.db
      .prepare(
        'INSERT INTO uploads(id,workspace_id,owner_id,kind,url,mime,size_bytes,path,data,storage,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      )
      .bind(
        upload.id,
        upload.workspaceId,
        upload.ownerId,
        upload.kind,
        upload.url,
        upload.mime,
        upload.size,
        upload.path ?? null,
        upload.data ?? null,
        upload.storage ?? null,
        iso(),
      )
      .run();
  }

  async getUpload(workspaceId: string, id: string) {
    const row = await this.db
      .prepare(
        'SELECT id,workspace_id AS "workspaceId",owner_id AS "ownerId",kind,coalesce(path,url) AS url,mime,size_bytes AS size,path,data,storage FROM uploads WHERE workspace_id=? AND id=?',
      )
      .bind(workspaceId, id)
      .first<Upload>();
    return row ? { ...row, size: Number(row.size) } : null;
  }

  async exportPage(
    workspaceId: string,
    cursor: string | null,
    snapshot: string,
    filter: ExportFilter = {},
  ) {
    const [archiveColumn, ai, attribution, full] = await Promise.all([
      this.archiveColumn(),
      this.aiColumn(),
      this.aiAttribution(),
      this.fullAccess(),
    ]);
    const before = cursor ? Number(cursor) : null;
    // The same filter is applied to every keyset page, so the snapshot,
    // status and date slice cannot drift between page 1 and page N.
    const params: unknown[] = [workspaceId, snapshot];
    let where = ` WHERE e.workspace_id=? AND e.deleted_at IS NULL AND ${archiveColumn} IS NULL AND e.created_at<=?`;
    if (filter.status) {
      where += ' AND e.status=?';
      params.push(filter.status);
    }
    if (filter.from) {
      where += ' AND e.created_at>=?';
      params.push(filter.from);
    }
    if (filter.to) {
      where += ' AND e.created_at<?';
      params.push(filter.to);
    }
    where += ' AND (? IS NULL OR e.order_no<?)';
    params.push(before, before);
    const rows = await withOrganizationDistrict((district) =>
      this.db
        .prepare(
          equipmentSelect(district, archiveColumn, ai, attribution, full) +
            where +
            ' ORDER BY e.order_no DESC LIMIT 251',
        )
        .bind(...params)
        .all<Row>(),
    );
    const pageRows = rows.results.slice(0, 250);
    const items = await this.attachImages(
      workspaceId,
      pageRows.map((row) => row as unknown as Equipment),
    );
    return {
      items,
      nextCursor: rows.results.length > 250 ? items[items.length - 1].orderNumber : null,
      snapshot,
    };
  }
}

export function createD1Repository(db: D1Database) {
  return new D1Repository(db);
}
