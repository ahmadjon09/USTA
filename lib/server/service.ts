import 'server-only';
import type { Repository } from './repository';
import type {
  AuditMeta,
  AuditQuery,
  AuditSource,
  Equipment,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentStatus,
  ExportFilter,
  ListQuery,
  OrganizationUpdate,
  RepairEntry,
  RepairPartUse,
  SparePartConsumption,
  User,
  Workspace,
} from '@/lib/types';
import type { EquipmentAiDraft } from '@/lib/ai-fields';
import type { StatisticsFilter } from '@/lib/admin-metrics';
import type { TopicContract, TopicMessageQuery, TopicScope } from '@/lib/topics';
import { assert } from './errors';
import { revokeUserTokens } from './oauth';

/**
 * The one service layer behind both the web router and the MCP server.
 *
 * Every mutation goes through here so permission checks, attribution
 * (`created_by`/`updated_by`/actor snapshots) and the audit log behave
 * identically no matter which entry point the user used. The actor always
 * comes from the authenticated session/token — never from tool arguments.
 */
export interface ServiceContext {
  user: User;
  source: AuditSource;
  clientId?: string | null;
  clientName?: string | null;
}

export interface RepairDetails {
  /** Markdown: what was actually fixed (required for a closing outcome). */
  fixed: string;
  /** Spare parts used; empty only together with `noParts: true`. */
  parts: RepairPartUse[];
  noParts?: boolean;
  /** Markdown: free-form notes of this repair. */
  notes: string;
}

const PUBLIC_ROLE_LABEL: Record<string, string> = {
  admin: 'admin',
  worker: 'usta (worker)',
};

export function roleLabel(role: string) {
  return PUBLIC_ROLE_LABEL[role] ?? role;
}

/** Validate/normalize parts of a repair; shared by every repair entry point. */
export function normalizeRepairParts(parts: RepairPartUse[] | undefined): RepairPartUse[] {
  const result: RepairPartUse[] = [];
  for (const part of parts ?? []) {
    const name = String(part.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const quantity = Math.floor(Number(part.quantity));
    assert(name.length >= 2, 400, 'Ishlatilgan qism nomini kiriting', 'INVALID_INPUT');
    assert(
      Number.isInteger(quantity) && quantity >= 1 && quantity <= 10_000,
      400,
      `“${name}” uchun soni 1 dan 10000 gacha bo‘lsin`,
      'INVALID_INPUT',
    );
    const price =
      part.price === null || part.price === undefined ? null : Math.floor(Number(part.price));
    assert(
      price === null || (Number.isInteger(price) && price >= 0),
      400,
      `“${name}” narxi manfiy bo‘lmasin`,
      'INVALID_INPUT',
    );
    const existing = result.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (existing) existing.quantity += quantity;
    else result.push({ name, quantity, price });
  }
  assert(result.length <= 20, 400, 'Bitta ta’mirda eng ko‘pi bilan 20 xil qism', 'INVALID_INPUT');
  return result;
}

/**
 * Server-side enforcement of the repair questions: before a device can be
 * marked repaired/unrepaired the caller must say what was fixed and which
 * parts were used (or explicitly that no parts were used).
 */
export function assertRepairDetails(details: RepairDetails | undefined) {
  assert(
    details && details.fixed.trim().length >= 2,
    400,
    'Avval ta’mir tafsilotini so‘rang: nima tuzatildi? Qaysi qismlar ishlatildi (nom, soni, narxi)? Izoh bormi? Javoblarsiz holatni yopib bo‘lmaydi.',
    'REPAIR_DETAILS_REQUIRED',
  );
  const parts = normalizeRepairParts(details!.parts);
  assert(
    parts.length > 0 || details!.noParts === true,
    400,
    'Avval so‘rang: qaysi ehtiyot qismlar ishlatildi? Hech qanday qism ishlatilmagan bo‘lsa, buni aniq tasdiqlang (no_parts).',
    'REPAIR_DETAILS_REQUIRED',
  );
  return { fixed: details!.fixed.trim().slice(0, 2000), parts, notes: (details!.notes ?? '').trim().slice(0, 2000) };
}

export function composeRepairNote(fixed: string, parts: RepairPartUse[], notes: string) {
  const lines = [fixed.trim()];
  if (parts.length) {
    lines.push('', '**Ishlatilgan qismlar:**');
    for (const part of parts)
      lines.push(`- ${part.name} × ${part.quantity}${part.price != null ? ` — ${part.price} so‘m` : ''}`);
  }
  if (notes.trim()) lines.push('', notes.trim());
  return lines.join('\n').slice(0, 2000);
}

async function revokeSafely(userId: string, clientId?: string | null) {
  try {
    await revokeUserTokens(userId, clientId);
  } catch (error) {
    // The database change already happened; a KV failure must not report it
    // as failed, but the operator still needs to see the security gap.
    console.warn('[MCP] Tokenlarni bekor qilib bo‘lmadi:', (error as Error)?.message);
  }
}

export class CrmService {
  constructor(
    private repo: Repository,
    private ctx: ServiceContext,
  ) {}

  get actor(): User {
    return this.ctx.user;
  }
  get workspaceId(): string {
    return this.ctx.user.workspaceId;
  }
  get source(): AuditSource {
    return this.ctx.source;
  }
  meta(): AuditMeta {
    return {
      source: this.ctx.source,
      clientId: this.ctx.clientId ?? null,
      clientName: this.ctx.clientName ?? null,
    };
  }
  requireAdmin() {
    assert(
      this.actor.role === 'admin',
      403,
      'Bu amal faqat administrator uchun',
      'FORBIDDEN',
    );
  }

  private async audit(
    action: string,
    entityType: string,
    entityId: string | null,
    summary: string,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
  ) {
    try {
      await this.repo.recordAudit(this.workspaceId, {
        actorId: this.actor.id,
        actorName: this.actor.fullName,
        actorRole: this.actor.role,
        source: this.ctx.source,
        clientId: this.ctx.clientId ?? null,
        clientName: this.ctx.clientName ?? null,
        action,
        entityType,
        entityId,
        summary,
        before: before ?? {},
        after: after ?? {},
      });
    } catch (error) {
      console.warn('[Audit] Yozuv saqlanmadi:', (error as Error)?.message);
    }
  }

  // ---------------------------------------------------------------- reads
  getWorkspaceSettings() {
    // Web parity: makon sozlamalari faqat administratorga ko‘rinadi.
    this.requireAdmin();
    return this.repo.getWorkspace(this.workspaceId);
  }
  summary() {
    return this.repo.summary(this.workspaceId);
  }
  listDevices(query: ListQuery) {
    return this.repo.listEquipment(this.workspaceId, query);
  }
  async getDevice(id: string, includeArchived = false): Promise<Equipment> {
    const device = await this.repo.getEquipment(this.workspaceId, id, { includeArchived });
    assert(device, 404, 'Qurilma topilmadi', 'NOT_FOUND');
    return device;
  }
  findByCode(code: string) {
    return this.repo.findByCode(this.workspaceId, code);
  }
  listOrganizations(query = '') {
    return this.repo.organizations(this.workspaceId, query);
  }
  organizationDirectory() {
    return this.repo.organizationDirectory(this.workspaceId);
  }
  equipmentCatalog() {
    return this.repo.equipmentCatalog();
  }
  listSpareParts() {
    return this.repo.spareParts(this.workspaceId);
  }
  phoneSuggestions(query: string) {
    return this.repo.phoneSuggestions(this.workspaceId, query);
  }
  listRecentActivity() {
    return this.repo.activity(this.workspaceId);
  }
  exportDevices(cursor: string | null, snapshot: string, filter?: ExportFilter) {
    return this.repo.exportPage(this.workspaceId, cursor, snapshot, filter);
  }
  getDeviceContract(equipmentId: string) {
    return this.repo.getTopicContract(this.workspaceId, equipmentId);
  }
  listRepairEntries(equipmentId: string) {
    return this.repo.listRepairEntries(this.workspaceId, equipmentId);
  }

  // -------------------------------------------------------------- devices
  async createDevice(input: EquipmentInput): Promise<Equipment> {
    const device = await this.repo.createEquipment(this.actor, input, this.meta());
    await this.audit('equipment.created', 'equipment', device.id, `Yangi qurilma: ${device.name}`, {}, {
      orderNumber: device.orderNumber,
      name: device.name,
      status: device.status,
      phone: device.phone,
    });
    return device;
  }

  async updateDevice(id: string, input: EquipmentUpdate): Promise<Equipment> {
    const before = await this.repo.getEquipment(this.workspaceId, id, { includeArchived: true });
    const device = await this.repo.updateEquipment(this.actor, id, input, this.meta());
    await this.audit(
      'equipment.updated',
      'equipment',
      id,
      `Qurilma yangilandi: ${device.name}`,
      before ? { status: before.status, name: before.name, archivedAt: before.archivedAt ?? null } : {},
      { status: device.status, name: device.name, archivedAt: device.archivedAt ?? null, version: device.version },
    );
    return device;
  }

  /**
   * File a repair visit and, for a closing outcome, move the device there.
   * Parts consumption follows the same stock rules as the web spare-parts
   * list: tracked stock decreases, untracked parts are only remembered.
   */
  async recordRepair(
    id: string,
    details: RepairDetails,
    outcome: RepairEntry['outcome'],
  ): Promise<{ entry: RepairEntry; equipment: Equipment; consumption: SparePartConsumption[] }> {
    const checked = assertRepairDetails(details);
    const current = await this.getDevice(id, true);
    assert(!current.archivedAt, 409, 'Arxivlangan qurilmani avval arxivdan chiqaring.', 'EQUIPMENT_ARCHIVED');
    const entry = await this.repo.createRepairEntry(this.workspaceId, id, {
      actor: this.actor,
      source: this.ctx.source,
      clientId: this.ctx.clientId ?? null,
      clientName: this.ctx.clientName ?? null,
      fixed: checked.fixed,
      notes: checked.notes,
      parts: checked.parts,
      outcome,
    });
    const consumption = await this.repo.consumeSpareParts(this.workspaceId, checked.parts);
    const status: EquipmentStatus =
      outcome === 'repaired' ? 'ready' : outcome === 'unrepaired' ? 'unrepaired' : 'repairing';
    const equipment = await this.repo.updateEquipment(
      this.actor,
      id,
      {
        version: current.version,
        status,
        repairNote: composeRepairNote(checked.fixed, checked.parts, checked.notes),
      },
      this.meta(),
    );
    await this.audit('equipment.repair_recorded', 'equipment', id, `Ta’mir yozuvi (${outcome}): ${equipment.name}`, {
      status: current.status,
    }, { status: equipment.status, fixed: checked.fixed, parts: checked.parts, notes: checked.notes });
    return { entry, equipment, consumption };
  }

  /** Close the repair stage; repair details are mandatory (see above). */
  async completeRepair(id: string, details: RepairDetails, outcome: 'repaired' | 'unrepaired') {
    return this.recordRepair(id, details, outcome);
  }

  /**
   * Plain status change. Closing outcomes (`ready`/`unrepaired`) require the
   * repair questions to be answered first — route those through
   * `completeRepair` so a repair entry is always filed.
   */
  async changeStatus(id: string, status: EquipmentStatus, details?: RepairDetails) {
    if (status === 'ready' || status === 'unrepaired') {
      assertRepairDetails(details);
      return this.completeRepair(id, details!, status === 'ready' ? 'repaired' : 'unrepaired');
    }
    const current = await this.getDevice(id, true);
    assert(!current.archivedAt, 409, 'Arxivlangan qurilmani avval arxivdan chiqaring.', 'EQUIPMENT_ARCHIVED');
    const equipment = await this.repo.updateEquipment(
      this.actor,
      id,
      { version: current.version, status },
      this.meta(),
    );
    await this.audit('equipment.status_changed', 'equipment', id, `Holat: ${current.status} → ${status}`, {
      status: current.status,
    }, { status });
    return { equipment };
  }

  async archiveDevice(id: string, archived: boolean) {
    const current = await this.getDevice(id, true);
    const equipment = await this.repo.updateEquipment(
      this.actor,
      id,
      { version: current.version, archived },
      this.meta(),
    );
    await this.audit(
      archived ? 'equipment.archived' : 'equipment.unarchived',
      'equipment',
      id,
      archived ? `Arxivga olindi: ${equipment.name}` : `Arxivdan chiqarildi: ${equipment.name}`,
      { archivedAt: current.archivedAt ?? null },
      { archivedAt: equipment.archivedAt ?? null },
    );
    return equipment;
  }

  async deleteDevice(id: string) {
    const before = await this.repo.getEquipment(this.workspaceId, id, { includeArchived: true });
    assert(before, 404, 'Qurilma topilmadi', 'NOT_FOUND');
    await this.repo.deleteEquipment(this.actor, id, this.meta());
    await this.audit('equipment.deleted', 'equipment', id, `O‘chirildi: ${before.name}`, {
      orderNumber: before.orderNumber,
      name: before.name,
      status: before.status,
    }, {});
  }

  /** Append uploaded images to a gallery, keeping the current order first. */
  async attachImages(id: string, kind: 'equipment' | 'receipt', uploadIds: string[]) {
    const current = await this.getDevice(id, true);
    assert(!current.archivedAt, 409, 'Arxivlangan qurilmani avval arxivdan chiqaring.', 'EQUIPMENT_ARCHIVED');
    const existing = (kind === 'equipment' ? current.photos : current.receipts).map((image) => image.id);
    const merged = [...existing, ...uploadIds.filter((uploadId) => !existing.includes(uploadId))];
    assert(merged.length <= 10, 400, 'Bir qurilmaga eng ko‘pi bilan 10 ta rasm', 'INVALID_INPUT');
    const equipment = await this.repo.updateEquipment(
      this.actor,
      id,
      kind === 'equipment'
        ? { version: current.version, photoIds: merged }
        : { version: current.version, receiptIds: merged },
      this.meta(),
    );
    await this.audit('equipment.images_attached', 'equipment', id, `Rasm biriktirildi (${kind}): ${merged.length} ta`, {
      [kind]: existing,
    }, { [kind]: merged });
    return equipment;
  }

  // ------------------------------------------------------------------- AI
  updateAiDraft(id: string, draft: EquipmentAiDraft) {
    return this.repo.updateEquipmentAi(this.workspaceId, id, draft, this.ctx.source === 'mcp' ? 'chatgpt-mcp' : 'web-app', {
      actor: this.actor,
      clientId: this.ctx.clientId ?? null,
      clientName: this.ctx.clientName ?? null,
    });
  }
  async approveAi(id: string) {
    this.requireAdmin();
    const result = await this.repo.approveEquipmentAi(this.actor, id, this.meta());
    await this.audit('equipment.ai_approved', 'equipment', id, 'AI taklif asosiy maydonlarga ko‘chirildi', {}, {
      applied: result.applied,
    });
    return result;
  }
  async rejectAi(id: string) {
    this.requireAdmin();
    const device = await this.repo.rejectEquipmentAi(this.actor, id, this.meta());
    await this.audit('equipment.ai_rejected', 'equipment', id, 'AI taklif rad etildi', {}, {});
    return device;
  }

  // -------------------------------------------------------- organizations
  async updateOrganization(id: string, input: OrganizationUpdate) {
    const organization = await this.repo.updateOrganization(this.workspaceId, id, input);
    await this.audit('organization.updated', 'organization', id, `Tashkilot yangilandi: ${organization.name}`, {}, {
      name: organization.name,
      districtId: organization.districtId ?? null,
    });
    return organization;
  }

  // ----------------------------------------------------------- spare parts
  async rememberSpareParts(names: string[]) {
    return this.repo.rememberSpareParts(this.workspaceId, names);
  }
  async deleteSparePart(id: string) {
    this.requireAdmin();
    await this.repo.deleteSparePart(this.workspaceId, id);
    await this.audit('spare_part.deleted', 'spare_part', id, 'Ehtiyot qism tavsiyalar ro‘yxatidan o‘chirildi', {}, {});
  }
  async updateSparePart(
    id: string,
    input: { name?: string; stockQuantity?: number | null; price?: number | null },
  ) {
    this.requireAdmin();
    const part = await this.repo.updateSparePart(this.workspaceId, id, input);
    await this.audit('spare_part.updated', 'spare_part', id, `Ehtiyot qism yangilandi: ${part.name}`, {}, {
      name: part.name,
      stockQuantity: part.stockQuantity ?? null,
      price: part.price ?? null,
    });
    return part;
  }

  // --------------------------------------------------------------- workers
  async listWorkers() {
    this.requireAdmin();
    return this.repo.workers(this.workspaceId);
  }
  async createWorker(input: { fullName: string; phone: string; role: 'admin' | 'worker'; passwordHash: string }) {
    this.requireAdmin();
    const worker = await this.repo.createWorker(this.workspaceId, input);
    await this.audit('worker.created', 'user', worker.id, `Yangi xodim: ${worker.fullName}`, {}, {
      fullName: worker.fullName,
      phone: worker.phone,
      role: worker.role,
    });
    return worker;
  }
  async setWorkerActive(id: string, active: boolean) {
    this.requireAdmin();
    await this.repo.updateWorker(this.actor, id, active);
    // Deactivation must cut MCP access in the same breath as web sessions.
    if (!active) await revokeSafely(id);
    await this.audit('worker.active_changed', 'user', id, active ? 'Xodim faollashtirildi' : 'Xodim deaktivatsiya qilindi', {}, { active });
  }
  async resetWorkerPassword(id: string, passwordHash: string) {
    this.requireAdmin();
    await this.repo.resetWorkerPassword(this.actor, id, passwordHash);
    await revokeSafely(id);
    await this.audit('worker.password_reset', 'user', id, 'Xodim paroli administrator tomonidan yangilandi', {}, {});
  }
  async deleteWorker(id: string) {
    this.requireAdmin();
    const target = await this.repo.getUser(id);
    await this.repo.deleteWorker(this.actor, id);
    await revokeSafely(id);
    await this.audit('worker.deleted', 'user', id, `Xodim o‘chirildi: ${target?.fullName ?? ''}`, {
      fullName: target?.fullName ?? null,
      role: target?.role ?? null,
    }, {});
  }

  // -------------------------------------------------------------- settings
  async updateWorkspaceSettings(input: Parameters<Repository['updateWorkspace']>[1]) {
    this.requireAdmin();
    const before = await this.repo.getWorkspace(this.workspaceId);
    const workspace: Workspace = await this.repo.updateWorkspace(this.workspaceId, input);
    await this.audit('workspace.updated', 'workspace', this.workspaceId, 'Servis markazi sozlamalari yangilandi', {
      name: before.name,
      city: before.city,
      requireHandoverPhoto: before.requireHandoverPhoto,
      voiceAssistantEnabled: before.voiceAssistantEnabled,
    }, {
      name: workspace.name,
      city: workspace.city,
      requireHandoverPhoto: workspace.requireHandoverPhoto,
      voiceAssistantEnabled: workspace.voiceAssistantEnabled,
    });
    return workspace;
  }

  // ------------------------------------------------------------------ self
  async updateMyProfile(input: { fullName: string; phone: string; avatarId?: string | null }) {
    const user = await this.repo.updateProfile(this.actor, input);
    await this.audit('profile.updated', 'user', user.id, 'Profil yangilandi', {}, {
      fullName: user.fullName,
      phone: user.phone,
    });
    return user;
  }
  /** Password change takes effect everywhere immediately, MCP included. */
  async changeMyPassword(newPasswordHash: string) {
    await this.repo.updatePassword(this.actor.id, newPasswordHash);
    await revokeSafely(this.actor.id);
    await this.audit('profile.password_changed', 'user', this.actor.id, 'Parol o‘zgartirildi; barcha MCP tokenlar bekor qilindi', {}, {});
  }
  /** Disconnect MCP: revoke this client's tokens (or all of them). */
  async disconnectMcp(clientId?: string | null) {
    const revoked = await revokeUserTokens(this.actor.id, clientId ?? null);
    await this.audit('mcp.disconnected', 'user', this.actor.id, 'MCP ulanish uzildi (tokenlar bekor qilindi)', {}, {
      clientId: clientId ?? null,
      revoked,
    });
    return revoked;
  }

  // ------------------------------------------------------------- admin data
  async getStatistics(filter: StatisticsFilter) {
    this.requireAdmin();
    return this.repo.equipmentStatistics(this.workspaceId, filter);
  }
  async listAudit(query: AuditQuery) {
    this.requireAdmin();
    return this.repo.listAudit(this.workspaceId, query);
  }
  async setDeviceContract(
    equipmentId: string,
    input: { issued: boolean; note?: string; correct?: boolean },
  ): Promise<TopicContract | null> {
    this.requireAdmin();
    const before = await this.repo.getTopicContract(this.workspaceId, equipmentId);
    const contract = await this.repo.saveTopicContract(this.workspaceId, equipmentId, input, this.actor, this.meta());
    await this.audit('contract.updated', 'equipment', equipmentId, input.issued ? 'Shartnoma berildi' : 'Shartnoma belgisi olib tashlandi', {
      issuedAt: before?.issuedAt ?? null,
    }, { issuedAt: contract?.issuedAt ?? null, note: input.note ?? '' });
    return contract;
  }

  // ---------------------------------------------------------- topics (feed)
  async topicDistricts() {
    this.requireAdmin();
    return this.repo.topicDistricts(this.actor);
  }
  async topicOrganizations(districtId: string | null, page: number, query: string) {
    this.requireAdmin();
    return this.repo.topicOrganizations(this.actor, districtId, page, query);
  }
  async topicMessages(query: TopicMessageQuery) {
    this.requireAdmin();
    return this.repo.topicMessages(this.actor, query);
  }
  async markTopicRead(equipmentId: string, version: number) {
    this.requireAdmin();
    return this.repo.markTopicRead(this.actor, equipmentId, version);
  }
  async markTopicScopeRead(scope: TopicScope, through: string) {
    this.requireAdmin();
    return this.repo.markTopicScopeRead(this.actor, scope, through);
  }
}
