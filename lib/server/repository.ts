import 'server-only';
import type {
  AuditEntry,
  AuditEntryInput,
  AuditMeta,
  AuditQuery,
  Equipment,
  EquipmentReference,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentPage,
  ExportFilter,
  ExportPage,
  ListQuery,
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
  SparePart,
  SparePartConsumption,
  Summary,
  Upload,
  User,
  UserCredential,
  Workspace,
} from '@/lib/types';
import type { EquipmentAiDraft, EquipmentAiSnapshot } from '@/lib/ai-fields';
import type { EquipmentStatistics, StatisticsFilter } from '@/lib/admin-metrics';
import type {
  TopicDistrict,
  TopicContract,
  TopicMessagePage,
  TopicMessageQuery,
  TopicOrganizationPage,
  TopicScope,
} from '@/lib/topics';
import { assert } from './errors';
export interface Repository {
  getWorkspace(id: string): Promise<Workspace>;
  updateWorkspace(
    id: string,
    input: {
      name: string;
      city: string;
      requireHandoverPhoto: boolean;
      voiceAssistantEnabled?: boolean;
      logoId?: string | null;
      qrSettings?: import('@/lib/types').QrPageSettings;
    },
  ): Promise<Workspace>;
  userByPhone(phone: string): Promise<UserCredential | null>;
  getUser(id: string): Promise<User | null>;
  session(id: string): Promise<{ user: User; expiresAt: string } | null>;
  createSession(id: string, userId: string, expiresAt: string): Promise<void>;
  deleteSession(id: string): Promise<void>;
  /** Revoke every session of a user except the one that changed the password. */
  deleteUserSessions(userId: string, exceptId?: string): Promise<void>;
  listEquipment(workspaceId: string, query: ListQuery): Promise<EquipmentPage>;
  getEquipment(
    workspaceId: string,
    id: string,
    options?: { includeArchived?: boolean },
  ): Promise<Equipment | null>;
  findByCode(workspaceId: string, code: string): Promise<Equipment | null>;
  publicEquipment(
    token: string,
  ): Promise<
    (PublicEquipment & { id: string; workspaceId: string; archivedAt?: string | null }) | null
  >;
  /** Device photo addressed by the public token, or null when it has none. */
  publicPhotoUpload(token: string): Promise<Upload | null>;
  /** Avatar of the staff member who accepted the device, addressed by token. */
  publicAvatarUpload(token: string): Promise<Upload | null>;
  createEquipment(user: User, input: EquipmentInput, meta?: AuditMeta): Promise<Equipment>;
  updateEquipment(
    user: User,
    id: string,
    input: EquipmentUpdate,
    meta?: AuditMeta,
  ): Promise<Equipment>;
  /**
   * MCP write path (see `docs/MCP-SERVER.md`). Only `model_ai`, `description_ai`,
   * `ai_updated_at`, `ai_source` and `ai_status='draft'` are written; the real
   * record - name, issue, photos, status, version - is untouched. Returns null
   * when the device does not exist in the workspace.
   */
  updateEquipmentAi(
    workspaceId: string,
    id: string,
    draft: EquipmentAiDraft,
    source: string,
    attribution?: {
      actor?: User;
      clientId?: string | null;
      clientName?: string | null;
    },
  ): Promise<(EquipmentAiSnapshot & { id: string }) | null>;
  /**
   * Administrator merges a draft into the real record: `model_ai` becomes the
   * device name, `description_ai` fills an empty issue (a customer's complaint
   * is never overwritten), and the draft is marked approved.
   */
  approveEquipmentAi(
    user: User,
    id: string,
    meta?: AuditMeta,
  ): Promise<EquipmentAiApproveResult>;
  /** Administrator discards a draft; the real record stays unchanged. */
  rejectEquipmentAi(user: User, id: string, meta?: AuditMeta): Promise<Equipment>;
  deleteEquipment(user: User, id: string, meta?: AuditMeta): Promise<void>;
  organizations(workspaceId: string, query?: string): Promise<Organization[]>;
  updateOrganization(
    workspaceId: string,
    id: string,
    input: OrganizationUpdate,
  ): Promise<OrganizationChoice>;
  /** Shared district directory and workspace choices, read once on app startup. */
  organizationDirectory(workspaceId: string): Promise<OrganizationDirectory>;
  /** Shared device-type dictionary, read once on app startup. */
  equipmentCatalog(): Promise<EquipmentReference[]>;
  /**
   * Spare parts typed by the workshop. Returned with the bootstrap payload and
   * cached in the browser, so the intake suggestions need no request.
   */
  spareParts(workspaceId: string): Promise<SparePart[]>;
  /** Insert-or-touch names; returns the complete, freshly ordered list. */
  rememberSpareParts(workspaceId: string, names: string[]): Promise<SparePart[]>;
  deleteSparePart(workspaceId: string, id: string): Promise<void>;
  /** Rename a part and/or set its tracked stock and unit price (0022). */
  updateSparePart(
    workspaceId: string,
    id: string,
    input: { name?: string; stockQuantity?: number | null; price?: number | null },
  ): Promise<SparePart>;
  /**
   * Decrement tracked stock for parts used by a repair (0022), the same way
   * the web flow expects; untracked or unknown parts are reported, not fatal.
   */
  consumeSpareParts(
    workspaceId: string,
    parts: RepairPartUse[],
  ): Promise<SparePartConsumption[]>;
  phoneSuggestions(workspaceId: string, query: string): Promise<string[]>;
  summary(workspaceId: string): Promise<Summary>;
  equipmentStatistics(workspaceId: string, filter: StatisticsFilter): Promise<EquipmentStatistics>;
  topicDistricts(user: User): Promise<TopicDistrict[]>;
  topicOrganizations(
    user: User,
    districtId: string | null,
    page: number,
    query: string,
  ): Promise<TopicOrganizationPage>;
  topicMessages(user: User, query: TopicMessageQuery): Promise<TopicMessagePage>;
  getTopicContract(workspaceId: string, equipmentId: string): Promise<TopicContract | null>;
  saveTopicContract(
    workspaceId: string,
    equipmentId: string,
    input: { issued: boolean; note?: string; /** Re-issue with a fresh server timestamp. */ correct?: boolean },
    actor?: User,
    meta?: AuditMeta,
  ): Promise<TopicContract | null>;
  markTopicRead(user: User, equipmentId: string, version: number): Promise<void>;
  markTopicScopeRead(user: User, scope: TopicScope, through: string): Promise<number>;
  activity(workspaceId: string): Promise<RepairLog[]>;
  workers(workspaceId: string): Promise<User[]>;
  createWorker(
    workspaceId: string,
    input: { fullName: string; phone: string; role: 'admin' | 'worker'; passwordHash: string },
  ): Promise<User>;
  updateWorker(user: User, id: string, active: boolean): Promise<void>;
  /** Administrator resets a worker password and revokes that worker's sessions. */
  resetWorkerPassword(user: User, id: string, passwordHash: string): Promise<void>;
  deleteWorker(user: User, id: string): Promise<void>;
  updateProfile(
    user: User,
    input: { fullName: string; phone: string; avatarId?: string | null },
  ): Promise<User>;
  updatePassword(userId: string, passwordHash: string): Promise<void>;
  saveUpload(upload: Upload): Promise<void>;
  getUpload(workspaceId: string, id: string): Promise<Upload | null>;
  /**
   * One keyset page of the Excel export. `filter` narrows the snapshot by
   * status and intake date; it is applied identically to every page so a
   * multi-page export always describes the same slice.
   */
  exportPage(
    workspaceId: string,
    cursor: string | null,
    snapshot: string,
    filter?: ExportFilter,
  ): Promise<ExportPage>;
  /** Append one audit row (0022). No-op result when 0022 is not applied. */
  recordAudit(workspaceId: string, entry: AuditEntryInput): Promise<void>;
  listAudit(
    workspaceId: string,
    query: AuditQuery,
  ): Promise<{ items: AuditEntry[]; total: number; page: number; pageSize: number }>;
  /** File one repair visit (0022); never edits earlier entries. */
  createRepairEntry(
    workspaceId: string,
    equipmentId: string,
    input: RepairEntryInput,
  ): Promise<RepairEntry>;
  listRepairEntries(workspaceId: string, equipmentId: string): Promise<RepairEntry[]>;
}
/**
 * The only production data store is Cloudflare D1 (SQLite). There is no
 * PostgreSQL/Hyperdrive path and no external Redis/Upstash dependency:
 *   * database → the `DB` D1 binding,
 *   * aggregate cache → the `CACHE` KV namespace,
 *   * rate limiting → the Workers rate-limit bindings.
 *
 * The in-memory demo (npm run demo) is the only other implementation and it is
 * explicitly disabled when NODE_ENV === 'production'.
 */
export async function withRepository<T>(fn: (repository: Repository) => Promise<T>): Promise<T> {
  const { isDemo, d1Database } = await import('./env');
  if (isDemo()) return (await import('./demo-repository')).withDemoRepository(fn);
  const db = d1Database();
  assert(
    db,
    503,
    'D1 ma’lumotlar bazasi ulanmagan. wrangler.toml ga [[d1_databases]] qo‘shing.',
    'DATABASE_NOT_CONFIGURED',
  );
  const { createD1Repository } = await import('./d1-repository');
  return fn(createD1Repository(db));
}
