import 'server-only';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Repository } from './repository';
import type {
  AuditEntry,
  AuditEntryInput,
  AuditMeta,
  AuditQuery,
  Equipment,
  EquipmentImage,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentStatus,
  ExportFilter,
  ListQuery,
  EquipmentAiApproveResult,
  Organization,
  OrganizationDirectory,
  OrganizationUpdate,
  RepairEntry,
  RepairEntryInput,
  RepairLog,
  RepairPartUse,
  SparePart,
  SparePartConsumption,
  Upload,
  User,
  UserCredential,
  Workspace,
} from '@/lib/types';
import {
  fallbackOwnerName,
  fallbackSerialNumber,
  inferKind,
  publicRecord,
  repairStageDates,
} from '@/lib/utils';
import {
  emptyToNull,
  AI_SOURCE_MAX,
  AI_SOURCE_WEB,
  type EquipmentAiAction,
  type EquipmentAiDraft,
  type EquipmentAiSnapshot,
} from '@/lib/ai-fields';
import { hashPassword } from './password';
import { assert } from './errors';
import { randomId, shortId } from './ids';
import { ACTIVITY_WINDOW_MS, creationDateRange } from '@/lib/date-range';
import { accessorySuggestions, normalizeAccessoryList } from '@/lib/accessories';
import { MAX_SPARE_PARTS, newSpareParts } from '@/lib/spare-parts';
import { normalizeSearch } from '@/lib/search-normalize';
import equipmentCatalogSeed from '@/db/d1/seeds/equipment-catalog.json';
import institutionSeed from '@/db/d1/seeds/namangan-institutions.json';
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
  type TopicContract,
  type TopicOrganization,
  type TopicOrganizationPage,
  type TopicScope,
} from '@/lib/topics';
const knownDistricts = new Set(institutionSeed.districts.map((district) => district.id));
interface DemoData {
  workspace: Workspace;
  users: UserCredential[];
  equipment: Equipment[];
  organizations: Organization[];
  spareParts: SparePart[];
  logs: RepairLog[];
  uploads: Upload[];
  sessions: { id: string; userId: string; expiresAt: string }[];
  lastOrder: number;
  topicContracts?: Record<string, TopicContract>;
  topicReads?: Record<string, Record<string, number>>;
  aiActions?: Record<string, EquipmentAiAction[]>;
  repairEntries?: Record<string, RepairEntry[]>;
  audit?: AuditEntry[];
}
export const DEMO_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';
const file = path.join(process.cwd(), '.data', 'demo.json');
const safeUser = (u: UserCredential): User => {
  const { passwordHash: _hash, deletedAt: _deletedAt, ...rest } = u;
  return rest;
};
function contractResult(contract: TopicContract | null | undefined): TopicContract | null {
  if (!contract?.issuedAt) return null;
  const result: TopicContract = { issuedAt: contract.issuedAt, note: contract.note };
  for (const key of [
    'issuedById',
    'issuedByName',
    'issuedByPhone',
    'updatedById',
    'updatedByName',
    'updatedAt',
  ] as const) {
    if (contract[key] !== null && contract[key] !== undefined)
      Object.assign(result, { [key]: contract[key] });
  }
  return result;
}
function resolveImageIds(
  ids: string[] | undefined,
  primaryId: string | null | undefined,
  current: EquipmentImage[] = [],
) {
  if (ids !== undefined) return ids;
  if (primaryId !== undefined) return primaryId ? [primaryId] : [];
  return current.map((image) => image.id);
}
/** Demo spare parts: reused parts appear next to the built-in suggestions. */
function demoSpareParts(): SparePart[] {
  const entries: [string, number][] = [
    ['220V kabel', 6],
    ['EKG kabeli', 4],
    ['USI datchigi', 3],
    ['Quvvat adapteri', 3],
    ['Kartridj', 2],
    ['Elektrodlar', 1],
  ];
  return entries.map(([name, usageCount]) => ({ id: crypto.randomUUID(), name, usageCount }));
}

async function seed(): Promise<DemoData> {
  const now = new Date();
  const passwordHash = await hashPassword('XoltDemo2026!');
  const users: UserCredential[] = [
    {
      id: DEMO_ADMIN_ID,
      workspaceId: DEMO_WORKSPACE_ID,
      fullName: 'Azizbek Karimov',
      phone: '+998901234567',
      role: 'admin',
      avatarUrl: null,
      active: true,
      passwordHash,
      createdAt: now.toISOString(),
    },
    ...['Javohir Rasulov', 'Sardor Aliyev', 'Madina Tursunova'].map((fullName, i) => ({
      id: crypto.randomUUID(),
      workspaceId: DEMO_WORKSPACE_ID,
      fullName,
      phone: `+99890${7654321 + i}`,
      role: 'worker' as const,
      avatarUrl: null,
      active: true,
      passwordHash,
      createdAt: now.toISOString(),
    })),
  ];
  const organizations: Organization[] = [
    'Viloyat diagnostika markazi',
    'Sihat klinikasi',
    'Shoshilinch tibbiy yordam markazi',
    'Markaziy klinik laboratoriya',
    'Nur diagnostika klinikasi',
    'Tibbiy reabilitatsiya markazi',
  ].map((name) => ({ id: crypto.randomUUID(), name, equipmentCount: 0 }));
  // Real directory labels with fictional equipment assignments, for previewing
  // the district charts. Existing demo files and legacy organizations stay intact.
  const regionalOrganizations = [
    'chortoq-tumani',
    'chust-tumani',
    'namangan-shahri',
    'davlatobod-tumani',
    'uychi-tumani',
    'kosonsoy-tumani',
  ].flatMap((districtId) => {
    const reference = institutionSeed.institutions.find((item) => item.districtId === districtId);
    return reference
      ? [{ id: crypto.randomUUID(), districtId, name: reference.name, equipmentCount: 0 }]
      : [];
  });
  const cityClinic = regionalOrganizations.find(
    (organization) => organization.districtId === 'namangan-shahri',
  );
  const cityHospital = institutionSeed.institutions.find((item) => item.id === 'NAM-095');
  if (cityHospital)
    regionalOrganizations.push({
      id: crypto.randomUUID(),
      name: cityHospital.name,
      districtId: cityHospital.districtId,
      equipmentCount: 0,
    });
  const devices = [
    'Mindray DP-10 ultratovush apparati',
    'Siemens Multix rentgen apparati',
    'Cardioline ECG200S EKG apparati',
    'Mindray BC-30S gematologik analizator',
    'Roche cobas c 111 biokimyo analizatori',
    'Philips IntelliVue bemor monitori',
    'Dräger Savina 300 sun’iy nafas oldirish apparati',
    'Fresenius 4008S gemodializ apparati',
    'Sysmex XN-330 laboratoriya analizatori',
    'GE MAC 2000 EKG apparati',
    'Canon RadPRO rentgen tizimi',
    'Mindray BeneHeart defibrillyator',
  ];
  const owners = [
    'Akmal Karimov',
    'Dilnoza Sobirova',
    'Jasur Mirzayev',
    'Shahnoza Olimova',
    'Bekzod Rahimov',
    'Nodira Usmonova',
    'Sardor Qodirov',
    'Malika Tursunova',
  ];
  const issues = [
    'Konveks datchik ulanganda tasvirda uzilishlar paydo bo‘ladi.',
    'Ekspozitsiya boshlanmayapti, generator xato kodini ko‘rsatmoqda.',
    'II va III kanallarda signal shovqinli. Elektrod ulanishini tekshirish kerak.',
    'Namuna olishda aspiratsiya xatosi qayd etilmoqda.',
    'Fotometr kalibrlash sinovidan o‘tmadi.',
    'SpO₂ datchigi ulanadi, ammo monitor ko‘rsatkichni o‘qimayapti.',
    'Nafas konturidagi bosim datchigi noto‘g‘ri qiymat ko‘rsatmoqda.',
    'Suv bosimi me’yorda bo‘lsa ham qurilma ogohlantirish bermoqda.',
    'Reaktiv uzatish paytida oqim notekis.',
    'EKG tasmasida takrorlanuvchi chiziqlar paydo bo‘lmoqda.',
    'Raqamli detektor orqali tasvir uzatilmayapti.',
    'Quvvat moduli o‘z-o‘zini tekshirishdan o‘tmayapti.',
  ];
  const repairs = [
    'Datchik ulagichi tekshirildi, tasvir sifati sinovdan o‘tkazildi.',
    'Generator ulanishlari tiklandi. Ekspozitsiya sinovi muvaffaqiyatli o‘tdi.',
    'EKG kabeli almashtirildi va barcha kanallar tekshirildi.',
    'Aspiratsiya yo‘li tozalandi, nazorat namunasi o‘lchandi.',
    'Fotometr qayta kalibrlandi va nazorat o‘lchovi bajarildi.',
    'SpO₂ modulida nosozlik aniqlandi. Mos ehtiyot qism topilmadi.',
    'Bosim datchigi almashtirildi va tizim sinovdan o‘tkazildi.',
    'Bosim sensori tekshirildi, filtr almashtirildi.',
    'Reaktiv uzatish yo‘li tozalandi, oqim sinovi bajarildi.',
    'EKG signali tekshirildi va kanallar qayta sozlandi.',
    'Detektor boshqaruv moduli nosoz. Ehtiyot qism topilmadi.',
    'Quvvat moduli almashtirildi, o‘z-o‘zini tekshirish muvaffaqiyatli o‘tdi.',
  ];
  const statuses: EquipmentStatus[] = [
    'repairing',
    'ready',
    'repairing',
    'returned',
    'ready',
    'unrepaired',
    'returned',
    'repairing',
    'returned',
    'ready',
    'unrepaired',
    'returned',
  ];
  const equipment: Equipment[] = Array.from({ length: 36 }, (_, i) => {
    const hoursAgo = i < 4 ? i * 2 : 6 + (i - 3) * 13;
    const d = new Date(now.getTime() - hoursAgo * 3_600_000 - 5 * 60_000);
    const createdAt = d.toISOString();
    const status = statuses[i % statuses.length];
    const changed = new Date(
      Math.min(now.getTime() - 60000, d.getTime() + 4 * 3600000),
    ).toISOString();
    const source =
      i >= 12 && i % 4 !== 0 && regionalOrganizations.length
        ? regionalOrganizations
        : organizations;
    const organization =
      i < 3
        ? cityClinic
        : i === 5
          ? regionalOrganizations.at(-1)
          : i % 7 === 6
            ? null
            : source[i % source.length];
    const name = devices[i % devices.length];
    return {
      id: crypto.randomUUID(),
      shortId: 'UX' + (0xa341 + i).toString(16).toUpperCase(),
      publicToken: randomId(),
      orderNumber: String(36 - i).padStart(6, '0'),
      name,
      serialNumber: ['F2L', 'VNB', 'C02', 'R58'][i % 4] + String(20261400 + i),
      ownerName: owners[i % owners.length],
      phone:
        '+998' +
        [
          '901234567',
          '935552244',
          '998881122',
          '977770088',
          '943331122',
          '913234567',
          '909876543',
          '995551234',
        ][i % 8],
      organizationId: organization?.id ?? null,
      organizationName: organization?.name ?? '',
      organizationDistrictId: organization?.districtId ?? null,
      issue: issues[i % issues.length],
      status,
      kind: inferKind(name),
      photoId: null,
      photoUrl: null,
      receiptId: null,
      receiptUrl: null,
      photos: [],
      receipts: [],
      breakdownAt: new Date(d.getTime() - 86400000).toISOString(),
      createdAt,
      updatedAt: changed,
      // A returned device keeps the outcome that closed its repair stage: most
      // were fixed, every third one is a "tuzatilmadi" the owner collected.
      ...(i % 3 === 1 && status === 'returned'
        ? { repairedAt: null, unrepairedAt: changed }
        : {
            repairedAt: status === 'repairing' || status === 'unrepaired' ? null : changed,
            unrepairedAt: status === 'unrepaired' ? changed : null,
          }),
      returnedAt: status === 'returned' ? changed : null,
      version: 1,
      createdById: users[i % 4].id,
      createdByName: users[i % 4].fullName,
      createdByPhone: users[i % 4].phone,
      createdByAvatarUrl: users[i % 4].avatarUrl,
      repairNote:
        status === 'repairing'
          ? ''
          : status === 'unrepaired' || (i % 3 === 1 && status === 'returned')
            ? 'Nosoz modul aniqlandi. Mos ehtiyot qism topilmagani uchun ta’mirlab bo‘lmadi.'
            : repairs[i % repairs.length],
      // Demo devices carry the suggested accessories so the field, the
      // details drawer and the Excel column are visible out of the box.
      accessories: accessorySuggestions(name).slice(0, i % 3 === 0 ? 1 : 2),
    };
  });
  const logs: RepairLog[] = equipment.flatMap((e, i) => {
    const logs: RepairLog[] = [
      {
        id: crypto.randomUUID(),
        equipmentId: e.id,
        equipmentName: e.name,
        orderNumber: e.orderNumber,
        actorName: e.createdByName,
        actorAvatarUrl: users.find((user) => user.fullName === e.createdByName)?.avatarUrl ?? null,
        action: 'created',
        fromStatus: null,
        toStatus: 'repairing',
        createdAt: e.createdAt,
        changes: {},
      },
    ];
    if (e.status !== 'repairing')
      logs.push({
        id: crypto.randomUUID(),
        equipmentId: e.id,
        equipmentName: e.name,
        orderNumber: e.orderNumber,
        actorName: users[(i + 1) % 4].fullName,
        actorAvatarUrl: users[(i + 1) % 4].avatarUrl,
        action: 'status_changed',
        fromStatus: 'repairing',
        toStatus: e.status,
        createdAt: e.updatedAt,
        changes: {
          after: {
            status: e.status,
            ...(e.repairNote ? { repairNote: e.repairNote } : {}),
          },
        },
      });
    return logs;
  });
  return {
    workspace: {
      id: DEMO_WORKSPACE_ID,
      name: 'Ustaxona servis markazi',
      city: 'Namangan',
      requireHandoverPhoto: false,
      voiceAssistantEnabled: false,
      logoId: null,
      logoUrl: null,
      qrSettings: { showPhoto: true, showTimeline: true, showAcceptedBy: true, theme: 'clinical' },
      dataVersion: 1,
    },
    users,
    equipment,
    organizations: [...organizations, ...regionalOrganizations],
    spareParts: demoSpareParts(),
    logs,
    uploads: [],
    sessions: [],
    lastOrder: 36,
  };
}
class DemoRepository implements Repository {
  dirty = false;
  constructor(private data: DemoData) {}
  private changed() {
    this.dirty = true;
    this.data.workspace.dataVersion++;
  }
  private inWorkspace(id: string) {
    assert(id === this.data.workspace.id, 404, 'Ish maydoni topilmadi');
  }
  private recordAiAction(
    equipmentId: string,
    action: EquipmentAiAction['action'],
    source: string,
    attribution?: { actor?: User; clientId?: string | null; clientName?: string | null },
  ) {
    const actor = attribution?.actor;
    const actions = (this.data.aiActions ??= {});
    (actions[equipmentId] ??= []).unshift({
      id: crypto.randomUUID(),
      action,
      actorId: actor?.id ?? null,
      actorName: actor?.fullName ?? null,
      actorPhone: actor?.phone ?? null,
      clientId: attribution?.clientId ?? null,
      clientName: attribution?.clientName ?? null,
      source: source.slice(0, AI_SOURCE_MAX) || 'chatgpt-mcp',
      createdAt: new Date().toISOString(),
    });
  }
  private enrich(e: Equipment): Equipment {
    const { deletedAt: _deletedAt, ...record } = e;
    const primaryPhotos = e.photoId && e.photoUrl ? [{ id: e.photoId, url: e.photoUrl }] : [];
    const primaryReceipts =
      e.receiptId && e.receiptUrl ? [{ id: e.receiptId, url: e.receiptUrl }] : [];
    const organization = this.data.organizations.find((o) => o.id === e.organizationId);
    return {
      ...record,
      archivedAt: e.archivedAt ?? null,
      organizationName: organization?.name ?? '',
      organizationDistrictId: organization?.districtId ?? null,
      accessories: normalizeAccessoryList(e.accessories),
      photos: e.photos?.length ? e.photos : primaryPhotos,
      receipts: e.receipts?.length ? e.receipts : primaryReceipts,
      repairEntries: [...(this.data.repairEntries?.[e.id] ?? [])],
      logs: undefined,
    };
  }
  private enrichLog(log: RepairLog): RepairLog {
    const actor = this.data.users.find(
      (user) =>
        user.workspaceId === this.data.workspace.id &&
        !user.deletedAt &&
        user.fullName === log.actorName,
    );
    return { ...log, actorAvatarUrl: actor?.avatarUrl ?? null };
  }
  private purgeExpiredLogs() {
    const since = Date.now() - ACTIVITY_WINDOW_MS;
    const before = this.data.logs.length;
    this.data.logs = this.data.logs.filter((log) => new Date(log.createdAt).getTime() >= since);
    if (this.data.logs.length !== before) this.dirty = true;
  }
  private gallery(ids: string[], workspaceId: string, kind: Upload['kind']) {
    assert(ids.length <= 10 && new Set(ids).size === ids.length, 400, 'Rasmlar ro‘yxati noto‘g‘ri');
    return ids.map((id) => {
      const image = this.upload(id, workspaceId, kind)!;
      return { id, url: image.path ?? image.url };
    });
  }
  private organization(name: string, districtId?: string | null) {
    const trimmed = name.trim();
    assertOrganizationName(trimmed, districtId);
    if (!trimmed) return null;
    assert(
      !districtId || knownDistricts.has(districtId),
      400,
      'Tanlangan tuman topilmadi',
      'INVALID_DISTRICT',
    );
    const key = organizationLookupKey(trimmed, districtId);
    let org = this.data.organizations.find(
      (o) => organizationLookupKey(o.name, o.districtId) === key,
    );
    if (!org) {
      org = {
        id: crypto.randomUUID(),
        name: trimmed,
        districtId: districtId ?? null,
        equipmentCount: 0,
      };
      this.data.organizations.push(org);
    }
    return org;
  }
  private upload(id: string | null | undefined, workspaceId: string, kind: Upload['kind']) {
    if (!id) return null;
    const u = this.data.uploads.find(
      (u) => u.id === id && u.workspaceId === workspaceId && u.kind === kind,
    );
    assert(u, 400, 'Rasm topilmadi yoki turi noto‘g‘ri');
    return u;
  }
  async getWorkspace(id: string) {
    this.inWorkspace(id);
    const logoId = this.data.workspace.logoId ?? null;
    const logo = logoId
      ? this.data.uploads.find((u) => u.workspaceId === id && u.id === logoId)
      : null;
    return {
      ...this.data.workspace,
      voiceAssistantEnabled: this.data.workspace.voiceAssistantEnabled ?? false,
      logoId,
      logoUrl: logo ? (logo.path ?? logo.url) : (this.data.workspace.logoUrl ?? null),
    };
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
    this.inWorkspace(id);
    const { logoId, qrSettings, voiceAssistantEnabled, ...fields } = input;
    Object.assign(this.data.workspace, fields);
    if (voiceAssistantEnabled !== undefined)
      this.data.workspace.voiceAssistantEnabled = voiceAssistantEnabled;
    if (qrSettings) this.data.workspace.qrSettings = qrSettings;
    if (logoId !== undefined) {
      const image = this.upload(logoId, id, 'avatar');
      this.data.workspace.logoId = logoId ?? null;
      this.data.workspace.logoUrl = image ? (image.path ?? image.url) : null;
    }
    this.changed();
    return this.getWorkspace(id);
  }
  async userByPhone(phone: string) {
    return this.data.users.find((u) => u.phone === phone && !u.deletedAt) ?? null;
  }
  async getUser(id: string) {
    const u = this.data.users.find((u) => u.id === id && !u.deletedAt);
    return u ? safeUser(u) : null;
  }
  async session(id: string) {
    const s = this.data.sessions.find((s) => s.id === id && new Date(s.expiresAt) > new Date());
    if (!s) return null;
    const u = await this.getUser(s.userId);
    return u?.active ? { user: u, expiresAt: s.expiresAt } : null;
  }
  async createSession(id: string, userId: string, expiresAt: string) {
    this.data.sessions.push({ id, userId, expiresAt });
    this.dirty = true;
  }
  async deleteSession(id: string) {
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    this.dirty = true;
  }
  async deleteUserSessions(userId: string, exceptId?: string) {
    this.data.sessions = this.data.sessions.filter(
      (s) => s.userId !== userId || (exceptId !== undefined && s.id === exceptId),
    );
    this.dirty = true;
  }
  async listEquipment(workspaceId: string, query: ListQuery) {
    this.inWorkspace(workspaceId);
    const q = normalizeSearch(query.search ?? '');
    const createdRange = creationDateRange(query.created);
    const items = this.data.equipment
      .filter(
        (e) =>
          !e.deletedAt &&
          (query.archived ? !!e.archivedAt : !e.archivedAt) &&
          (!query.organizationId || e.organizationId === query.organizationId),
      )
      .map((e) => this.enrich(e))
      .filter(
        (e) => !createdRange || (e.createdAt >= createdRange.from && e.createdAt < createdRange.to),
      )
      .filter(
        (e) =>
          (!query.status || e.status === query.status) &&
          (!query.onlyMissingAi || (!emptyToNull(e.modelAi) && !emptyToNull(e.descriptionAi))) &&
          (query.contractIssued === undefined ||
            Boolean(this.data.topicContracts?.[e.id]?.issuedAt) === query.contractIssued) &&
          (!q ||
            [
              e.name,
              e.serialNumber,
              e.ownerName,
              e.phone,
              e.organizationName,
              e.orderNumber,
              e.shortId,
              ...e.accessories,
            ].some((v) => normalizeSearch(v).includes(q))),
      );
    items.sort(
      (a, b) =>
        (query.sort === 'oldest' ? 1 : -1) * (Number(a.orderNumber) - Number(b.orderNumber)),
    );
    const page = query.page ?? 1,
      pageSize = query.limit ?? 8;
    return {
      items: items.slice((page - 1) * pageSize, page * pageSize),
      total: items.length,
      page,
      pageSize,
    };
  }
  async getEquipment(
    workspaceId: string,
    id: string,
    { includeArchived = false }: { includeArchived?: boolean } = {},
  ) {
    this.inWorkspace(workspaceId);
    this.purgeExpiredLogs();
    const e = this.data.equipment.find(
      (e) => e.id === id && !e.deletedAt && (includeArchived || !e.archivedAt),
    );
    if (!e) return null;
    return {
      ...this.enrich(e),
      aiActions: this.data.aiActions?.[id] ?? [],
      logs: this.data.logs
        .filter((l) => l.equipmentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((log) => this.enrichLog(log)),
    };
  }
  async findByCode(workspaceId: string, code: string) {
    this.inWorkspace(workspaceId);
    const e = this.data.equipment.find(
      (e) => !e.deletedAt && [e.shortId, e.publicToken, e.orderNumber, e.id].includes(code),
    );
    return e ? this.getEquipment(workspaceId, e.id, { includeArchived: true }) : null;
  }
  /** The avatar upload of the worker who accepted the device, if any. */
  private acceptedAvatar(e: Equipment) {
    const creator = this.data.users.find((u) => u.id === e.createdById);
    if (!creator?.avatarUrl) return null;
    return (
      this.data.uploads.find(
        (u) =>
          u.workspaceId === this.data.workspace.id &&
          u.kind === 'avatar' &&
          (u.path === creator.avatarUrl || u.url === creator.avatarUrl),
      ) ?? null
    );
  }
  async publicEquipment(token: string) {
    const e = this.data.equipment.find((e) => e.publicToken === token && !e.deletedAt);
    if (!e) return null;
    const safe = publicRecord(e, this.data.workspace.name);
    return {
      ...safe,
      qrSettings: this.data.workspace.qrSettings ?? {
        showPhoto: true,
        showTimeline: true,
        showAcceptedBy: true,
        theme: 'clinical',
      },
      photoUrl: e.photoId ? `/api/public/${token}/photo` : null,
      acceptedBy: safe.acceptedBy
        ? {
            ...safe.acceptedBy,
            // Token-scoped, exactly like the device photo.
            avatarUrl: this.acceptedAvatar(e) ? `/api/public/${token}/avatar` : null,
          }
        : null,
      id: e.id,
      workspaceId: this.data.workspace.id,
      archivedAt: e.archivedAt ?? null,
    };
  }
  async publicAvatarUpload(token: string) {
    const e = this.data.equipment.find((e) => e.publicToken === token && !e.deletedAt);
    return e ? this.acceptedAvatar(e) : null;
  }
  async publicPhotoUpload(token: string) {
    const e = this.data.equipment.find((e) => e.publicToken === token && !e.deletedAt);
    if (!e?.photoId) return null;
    return (
      this.data.uploads.find(
        (u) => u.workspaceId === this.data.workspace.id && u.id === e.photoId,
      ) ?? null
    );
  }
  async createEquipment(user: User, input: EquipmentInput, meta?: AuditMeta) {
    this.inWorkspace(user.workspaceId);
    const serialNumber = fallbackSerialNumber(input.serialNumber),
      ownerName = fallbackOwnerName(input.ownerName);
    const photoIds = resolveImageIds(input.photoIds, input.photoId);
    const photos = this.gallery(photoIds, user.workspaceId, 'equipment');
    const org = this.organization(input.organizationName, input.organizationDistrictId);
    const now = new Date().toISOString();
    const { photoIds: _photoIds, ...fields } = input;
    const e: Equipment = {
      ...fields,
      serialNumber,
      ownerName,
      id: crypto.randomUUID(),
      shortId: shortId(),
      publicToken: randomId(),
      orderNumber: String(++this.data.lastOrder).padStart(6, '0'),
      organizationId: org?.id ?? null,
      organizationName: org?.name ?? '',
      organizationDistrictId: org?.districtId ?? null,
      status: 'repairing',
      kind: input.kind ?? inferKind(input.name),
      photoId: photoIds[0] ?? null,
      photoUrl: photos[0]?.url ?? null,
      photos,
      receiptId: null,
      receiptUrl: null,
      receipts: [],
      breakdownAt: input.breakdownAt ?? now,
      createdAt: now,
      updatedAt: now,
      repairedAt: null,
      unrepairedAt: null,
      returnedAt: null,
      version: 1,
      createdById: user.id,
      createdByName: user.fullName,
      createdByPhone: user.phone,
      createdByAvatarUrl: user.avatarUrl,
      repairNote: '',
      accessories: normalizeAccessoryList(input.accessories),
    };
    this.data.equipment.push(e);
    this.purgeExpiredLogs();
    this.log(user, e, 'created', null, { source: meta?.source ?? 'web' }, meta);
    this.changed();
    return this.enrich(e);
  }
  private log(
    user: User,
    e: Equipment,
    action: RepairLog['action'],
    fromStatus: EquipmentStatus | null,
    changes: Record<string, unknown>,
    meta?: AuditMeta,
  ) {
    this.data.logs.push({
      id: crypto.randomUUID(),
      equipmentId: e.id,
      equipmentName: e.name,
      orderNumber: e.orderNumber,
      actorName: user.fullName,
      actorAvatarUrl: user.avatarUrl,
      action,
      fromStatus,
      toStatus: e.status,
      createdAt: new Date().toISOString(),
      changes,
      source: meta?.source ?? 'web',
      clientId: meta?.clientId ?? null,
      clientName: meta?.clientName ?? null,
    });
  }
  async updateEquipment(user: User, id: string, input: EquipmentUpdate, meta?: AuditMeta) {
    this.inWorkspace(user.workspaceId);
    const e = this.data.equipment.find((e) => e.id === id && !e.deletedAt);
    assert(e, 404, 'Qurilma topilmadi');
    const hasOtherChanges = Object.entries(input).some(
      ([key, value]) => key !== 'version' && key !== 'archived' && value !== undefined,
    );
    assert(
      !e.archivedAt || (input.archived === false && !hasOtherChanges),
      409,
      'Arxivlangan qurilmani avval arxivdan chiqaring.',
      'EQUIPMENT_ARCHIVED',
    );
    assert(
      e.version === input.version,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    const before = { ...e };
    const status = input.status ?? e.status;
    const current = this.enrich(e);
    const photoIds = resolveImageIds(input.photoIds, input.photoId, current.photos),
      receiptIds = resolveImageIds(input.receiptIds, input.receiptId, current.receipts),
      photos = this.gallery(photoIds, user.workspaceId, 'equipment'),
      receipts = this.gallery(receiptIds, user.workspaceId, 'receipt');
    assert(
      !(status === 'returned' && this.data.workspace.requireHandoverPhoto && !receiptIds.length),
      400,
      'Topshirish rasmi majburiy',
    );
    const organization = updatedOrganization(current, input);
    const org = organization
      ? this.organization(organization.name, organization.districtId)
      : undefined;
    const {
      version: _version,
      organizationName: _organizationName,
      organizationDistrictId: _districtId,
      photoId: _photoId,
      photoIds: _photoIds,
      receiptId: _receiptId,
      receiptIds: _receiptIds,
      status: _status,
      archived: _archived,
      ...fields
    } = input;
    Object.assign(e, fields);
    e.serialNumber = fallbackSerialNumber(e.serialNumber);
    e.ownerName = fallbackOwnerName(e.ownerName);
    if (input.repairNote !== undefined) e.repairNote = input.repairNote.trim();
    e.accessories = normalizeAccessoryList(e.accessories);
    if (org !== undefined) {
      e.organizationId = org?.id ?? null;
      e.organizationName = org?.name ?? '';
      e.organizationDistrictId = org?.districtId ?? null;
    }
    if (input.name) e.kind = input.kind ?? inferKind(input.name);
    const now = new Date().toISOString();
    e.status = status;
    e.archivedAt =
      input.archived === true ? now : input.archived === false ? null : (e.archivedAt ?? null);
    e.photoId = photoIds[0] ?? null;
    e.photoUrl = photos[0]?.url ?? null;
    e.photos = photos;
    e.receiptId = receiptIds[0] ?? null;
    e.receiptUrl = receipts[0]?.url ?? null;
    e.receipts = receipts;
    e.updatedAt = now;
    e.updatedById = user.id;
    e.updatedByName = user.fullName;
    e.updatedByPhone = user.phone;
    e.version++;
    Object.assign(e, repairStageDates(status, e, now));
    const diffEntries = Object.entries(e).filter(
      ([k, v]) =>
        !['version', 'updatedAt', 'logs'].includes(k) &&
        JSON.stringify(v) !== JSON.stringify(before[k as keyof Equipment]),
    );
    const changes: Record<string, unknown> = {
      ...Object.fromEntries(
        diffEntries.map(([k, v]) => [k, { from: before[k as keyof Equipment], to: v }]),
      ),
      before: Object.fromEntries(diffEntries.map(([k]) => [k, before[k as keyof Equipment]])),
      after: Object.fromEntries(diffEntries.map(([k, v]) => [k, v])),
    };
    this.purgeExpiredLogs();
    this.log(
      user,
      e,
      status !== before.status ? 'status_changed' : 'updated',
      before.status,
      { ...changes, source: meta?.source ?? 'web' },
      meta,
    );
    this.changed();
    return this.getEquipment(user.workspaceId, id, { includeArchived: true }) as Promise<Equipment>;
  }
  /** In-memory twin of the D1 AI write path: AI columns only, always a draft. */
  async updateEquipmentAi(
    workspaceId: string,
    id: string,
    draft: EquipmentAiDraft,
    source: string,
    attribution?: { actor?: User; clientId?: string | null; clientName?: string | null },
  ): Promise<(EquipmentAiSnapshot & { id: string }) | null> {
    this.inWorkspace(workspaceId);
    const e = this.data.equipment.find((record) => record.id === id && !record.deletedAt);
    if (!e) return null;
    const actor = attribution?.actor;
    e.modelAi = draft.modelAi;
    e.descriptionAi = draft.descriptionAi;
    e.aiUpdatedAt = new Date().toISOString();
    e.aiSource = source.slice(0, AI_SOURCE_MAX) || 'chatgpt-mcp';
    e.aiStatus = 'draft';
    e.aiActorId = actor?.id ?? null;
    e.aiActorName = actor?.fullName ?? null;
    e.aiActorPhone = actor?.phone ?? null;
    e.aiClientId = attribution?.clientId ?? null;
    e.aiClientName = attribution?.clientName ?? null;
    e.aiReviewerId = null;
    e.aiReviewerName = null;
    e.aiReviewerPhone = null;
    this.recordAiAction(id, 'draft', e.aiSource, attribution);
    this.changed();
    return {
      id: e.id,
      modelAi: e.modelAi,
      descriptionAi: e.descriptionAi,
      aiStatus: e.aiStatus,
      aiUpdatedAt: e.aiUpdatedAt,
      aiSource: e.aiSource,
      aiActorId: e.aiActorId,
      aiActorName: e.aiActorName,
      aiActorPhone: e.aiActorPhone,
      aiClientId: e.aiClientId,
      aiClientName: e.aiClientName,
      aiReviewerId: e.aiReviewerId,
      aiReviewerName: e.aiReviewerName,
      aiReviewerPhone: e.aiReviewerPhone,
    };
  }

  async approveEquipmentAi(user: User, id: string, meta?: AuditMeta): Promise<EquipmentAiApproveResult> {
    assert(user.role === 'admin', 403, 'AI taklifini faqat administrator tasdiqlay oladi.', 'FORBIDDEN');
    this.inWorkspace(user.workspaceId);
    const e = this.data.equipment.find((record) => record.id === id && !record.deletedAt);
    assert(e, 404, 'Qurilma topilmadi');
    assert(
      !e.archivedAt,
      409,
      'Arxivlangan qurilmani avval arxivdan chiqaring.',
      'EQUIPMENT_ARCHIVED',
    );
    const modelAi = emptyToNull(e.modelAi),
      descriptionAi = emptyToNull(e.descriptionAi);
    assert(
      modelAi || descriptionAi,
      409,
      'AI taklifi topilmadi. Avval MCP orqali ma’lumot yozilsin.',
      'AI_DRAFT_EMPTY',
    );
    const before = { ...e };
    const name = modelAi ?? e.name,
      issue = descriptionAi && !e.issue.trim() ? descriptionAi : e.issue,
      applied = { name: name !== e.name, issue: issue !== e.issue };
    e.name = name;
    e.issue = issue;
    e.aiStatus = 'approved';
    e.aiUpdatedAt = new Date().toISOString();
    e.aiReviewerId = user.id;
    e.aiReviewerName = user.fullName;
    e.aiReviewerPhone = user.phone;
    this.recordAiAction(id, 'approved', AI_SOURCE_WEB, { actor: user });
    e.version++;
    e.updatedAt = e.aiUpdatedAt;
    this.log(user, e, 'updated', before.status, {
      before: Object.fromEntries(
        Object.keys(applied)
          .filter((key) => applied[key as keyof typeof applied])
          .map((key) => [key, before[key as 'name' | 'issue']]),
      ),
      after: Object.fromEntries(
        Object.keys(applied)
          .filter((key) => applied[key as keyof typeof applied])
          .map((key) => [key, key === 'name' ? name : issue]),
      ),
      ai: { status: 'approved', applied },
      source: meta?.source ?? 'web',
    }, meta);
    this.changed();
    const equipment = (await this.getEquipment(user.workspaceId, id, {
      includeArchived: true,
    })) as Equipment;
    return { equipment, applied };
  }

  async rejectEquipmentAi(user: User, id: string, _meta?: AuditMeta): Promise<Equipment> {
    assert(user.role === 'admin', 403, 'AI taklifini faqat administrator rad eta oladi.', 'FORBIDDEN');
    this.inWorkspace(user.workspaceId);
    const e = this.data.equipment.find((record) => record.id === id && !record.deletedAt);
    assert(e, 404, 'Qurilma topilmadi');
    e.aiStatus = 'rejected';
    e.aiUpdatedAt = new Date().toISOString();
    e.aiReviewerId = user.id;
    e.aiReviewerName = user.fullName;
    e.aiReviewerPhone = user.phone;
    this.recordAiAction(id, 'rejected', AI_SOURCE_WEB, { actor: user });
    this.changed();
    return (await this.getEquipment(user.workspaceId, id, { includeArchived: true })) as Equipment;
  }

  async deleteEquipment(user: User, id: string, _meta?: AuditMeta) {
    this.inWorkspace(user.workspaceId);
    const index = this.data.equipment.findIndex((e) => e.id === id && !e.deletedAt);
    assert(index !== -1, 404, 'Qurilma topilmadi');
    const [removed] = this.data.equipment.splice(index, 1);
    if (this.data.topicContracts) delete this.data.topicContracts[id];
    if (this.data.aiActions) delete this.data.aiActions[id];
    if (this.data.repairEntries) delete this.data.repairEntries[id];
    for (const reads of Object.values(this.data.topicReads ?? {})) delete reads[id];
    this.data.logs = this.data.logs.filter((l) => l.equipmentId !== id);
    const candidateUploadIds = new Set(
      [
        removed.photoId,
        removed.receiptId,
        ...(removed.photos ?? []).map((p) => p.id),
        ...(removed.receipts ?? []).map((r) => r.id),
      ].filter((v): v is string => !!v),
    );
    if (candidateUploadIds.size) {
      this.data.uploads = this.data.uploads.filter(
        (u) =>
          !candidateUploadIds.has(u.id) ||
          this.data.workspace.logoId === u.id ||
          this.data.equipment.some(
            (e) =>
              e.photoId === u.id ||
              e.receiptId === u.id ||
              e.photos?.some((p) => p.id === u.id) ||
              e.receipts?.some((r) => r.id === u.id),
          ),
      );
    }
    this.changed();
  }
  async organizations(workspaceId: string, query = '') {
    this.inWorkspace(workspaceId);
    const raw = query.trim().toLowerCase(),
      folded = normalizeOrganizationName(query);
    return this.data.organizations
      .map((o) => ({
        ...o,
        equipmentCount: this.data.equipment.filter(
          (e) => !e.deletedAt && !e.archivedAt && e.organizationId === o.id,
        ).length,
      }))
      .filter(
        (o) =>
          o.equipmentCount > 0 &&
          (o.name.toLowerCase().includes(raw) ||
            (!!o.districtId && normalizeOrganizationName(o.name).includes(folded))),
      )
      .sort((a, b) => b.equipmentCount - a.equipmentCount)
      .slice(0, 100);
  }
  async updateOrganization(workspaceId: string, id: string, input: OrganizationUpdate) {
    this.inWorkspace(workspaceId);
    const org = this.data.organizations.find((o) => o.id === id);
    assert(org, 404, 'Tashkilot topilmadi');
    const name = input.name.trim();
    const districtId = input.districtId === undefined ? (org.districtId ?? null) : input.districtId;
    assert(
      !districtId || knownDistricts.has(districtId),
      400,
      'Tanlangan tuman topilmadi',
      'INVALID_DISTRICT',
    );
    const key = organizationLookupKey(name, districtId);
    assert(
      !this.data.organizations.some(
        (o) => o.id !== id && organizationLookupKey(o.name, o.districtId) === key,
      ),
      409,
      'Bu nomdagi tashkilot tanlangan hududda mavjud',
      'ORGANIZATION_EXISTS',
    );
    org.name = name;
    org.districtId = districtId;
    this.changed();
    return { id, name, districtId };
  }
  async organizationDirectory(workspaceId: string): Promise<OrganizationDirectory> {
    this.inWorkspace(workspaceId);
    return {
      ...institutionSeed,
      saved: this.data.organizations
        .map(({ id, name, districtId }) => ({ id, name, districtId: districtId ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    };
  }
  async equipmentCatalog() {
    return equipmentCatalogSeed;
  }

  async spareParts(workspaceId: string) {
    this.inWorkspace(workspaceId);
    return [...(this.data.spareParts ?? [])]
      .sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name))
      .slice(0, MAX_SPARE_PARTS)
      .map((part) => ({ ...part }));
  }

  async rememberSpareParts(workspaceId: string, names: string[]) {
    this.inWorkspace(workspaceId);
    this.data.spareParts ??= [];
    const fresh = newSpareParts(names);
    for (const name of fresh) {
      const existing = this.data.spareParts.find(
        (part) => normalizeSearch(part.name) === normalizeSearch(name),
      );
      if (existing) {
        // Keep the spelling stored first: a Cyrillic retype must not rename
        // the suggestion for everyone else.
        existing.usageCount++;
      } else {
        this.data.spareParts.push({ id: crypto.randomUUID(), name, usageCount: 1 });
      }
    }
    if (fresh.length) this.dirty = true;
    return this.spareParts(workspaceId);
  }

  async deleteSparePart(workspaceId: string, id: string) {
    this.inWorkspace(workspaceId);
    this.data.spareParts ??= [];
    const index = this.data.spareParts.findIndex((part) => part.id === id);
    assert(index !== -1, 404, 'Ehtiyot qism topilmadi');
    this.data.spareParts.splice(index, 1);
    this.dirty = true;
  }

  async updateSparePart(
    workspaceId: string,
    id: string,
    input: { name?: string; stockQuantity?: number | null; price?: number | null },
  ) {
    this.inWorkspace(workspaceId);
    this.data.spareParts ??= [];
    const part = this.data.spareParts.find((item) => item.id === id);
    assert(part, 404, 'Ehtiyot qism topilmadi');
    if (input.name !== undefined) part.name = input.name;
    if (input.stockQuantity !== undefined) part.stockQuantity = input.stockQuantity;
    if (input.price !== undefined) part.price = input.price;
    this.dirty = true;
    return { ...part };
  }

  async consumeSpareParts(workspaceId: string, parts: RepairPartUse[]) {
    this.inWorkspace(workspaceId);
    this.data.spareParts ??= [];
    const results: SparePartConsumption[] = [];
    for (const use of parts) {
      const key = normalizeSearch(use.name);
      const part = this.data.spareParts.find((item) => normalizeSearch(item.name) === key);
      if (!part) {
        await this.rememberSpareParts(workspaceId, [use.name]).catch(() => undefined);
        results.push({ name: use.name, requested: use.quantity, before: null, after: null, tracked: false });
        continue;
      }
      const before = part.stockQuantity ?? null;
      if (before === null) {
        results.push({ name: use.name, requested: use.quantity, before: null, after: null, tracked: false });
        continue;
      }
      part.stockQuantity = Math.max(before - use.quantity, 0);
      this.dirty = true;
      results.push({ name: use.name, requested: use.quantity, before, after: part.stockQuantity, tracked: true });
    }
    return results;
  }

  async recordAudit(workspaceId: string, entry: AuditEntryInput) {
    this.inWorkspace(workspaceId);
    (this.data.audit ??= []).unshift({
      id: crypto.randomUUID(),
      workspaceId,
      actorId: entry.actorId,
      actorName: entry.actorName,
      actorRole: entry.actorRole ?? null,
      source: entry.source,
      clientId: entry.clientId ?? null,
      clientName: entry.clientName ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      summary: (entry.summary ?? '').slice(0, 500),
      before: entry.before ?? {},
      after: entry.after ?? {},
      createdAt: new Date().toISOString(),
    });
    this.dirty = true;
  }

  async listAudit(workspaceId: string, query: AuditQuery) {
    this.inWorkspace(workspaceId);
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const filtered = (this.data.audit ?? []).filter(
      (entry) =>
        (!query.entityType || entry.entityType === query.entityType) &&
        (!query.entityId || entry.entityId === query.entityId) &&
        (!query.actorId || entry.actorId === query.actorId) &&
        (!query.source || entry.source === query.source) &&
        (!query.action || entry.action === query.action),
    );
    return {
      items: filtered.slice((page - 1) * pageSize, page * pageSize).map((entry) => ({ ...entry })),
      total: filtered.length,
      page,
      pageSize,
    };
  }

  async createRepairEntry(workspaceId: string, equipmentId: string, input: RepairEntryInput) {
    this.inWorkspace(workspaceId);
    const device = this.data.equipment.find((e) => e.id === equipmentId && !e.deletedAt);
    assert(device, 404, 'Qurilma topilmadi');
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
      createdAt: new Date().toISOString(),
    };
    const entries = (this.data.repairEntries ??= {});
    (entries[equipmentId] ??= []).unshift(entry);
    this.dirty = true;
    return { ...entry, parts: [...entry.parts] };
  }

  async listRepairEntries(workspaceId: string, equipmentId: string) {
    this.inWorkspace(workspaceId);
    return (this.data.repairEntries?.[equipmentId] ?? []).map((entry) => ({
      ...entry,
      parts: [...entry.parts],
    }));
  }

  async phoneSuggestions(workspaceId: string, query: string) {
    this.inWorkspace(workspaceId);
    return [
      ...new Set(
        this.data.equipment.filter((e) => !e.deletedAt && !e.archivedAt).map((e) => e.phone),
      ),
    ]
      .filter((p) => p.includes(query.replace(/[^\d+]/g, '')))
      .slice(0, 8);
  }
  async equipmentStatistics(
    workspaceId: string,
    filter: StatisticsFilter,
  ): Promise<EquipmentStatistics> {
    this.inWorkspace(workspaceId);
    const districts = new Map(
      this.data.organizations.map((org) => [org.id, org.districtId ?? null]),
    );
    const groups = new Map<string, EquipmentStatisticsGroup>();
    const counts = new Map<string, number>();
    for (const device of this.data.equipment) {
      if (
        device.deletedAt ||
        device.archivedAt ||
        (filter.range &&
          (device.createdAt < filter.range.from || device.createdAt >= filter.range.to))
      )
        continue;
      const districtId = device.organizationId
        ? (districts.get(device.organizationId) ?? null)
        : null;
      const key = JSON.stringify([districtId, device.status, device.kind]);
      const group = groups.get(key) ?? {
        districtId,
        status: device.status,
        kind: device.kind,
        count: 0,
      };
      group.count++;
      groups.set(key, group);
      if (filter.districtId === undefined || filter.districtId === districtId)
        counts.set(device.name, (counts.get(device.name) ?? 0) + 1);
    }
    const pageSize = STATISTICS_NAME_PAGE_SIZE;
    const items = Array.from(counts, ([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice((filter.page - 1) * pageSize, filter.page * pageSize);
    return {
      checkedAt: new Date().toISOString(),
      groups: [...groups.values()],
      names: { items, total: counts.size, page: filter.page, pageSize },
    };
  }

  private topicRecords(user: User) {
    this.inWorkspace(user.workspaceId);
    const reads = this.data.topicReads?.[user.id] ?? {};
    const organizations = new Map(
      this.data.organizations.map((organization) => [organization.id, organization]),
    );
    return this.data.equipment
      .filter((item) => !item.deletedAt && !item.archivedAt)
      .map((item) => {
        const organization = item.organizationId
          ? organizations.get(item.organizationId)
          : undefined;
        return {
          item,
          districtId: organization?.districtId ?? null,
          organizationName: organization?.name ?? '',
          unread: (reads[item.id] ?? 0) < item.version,
        };
      });
  }

  async topicDistricts(user: User): Promise<TopicDistrict[]> {
    const records = this.topicRecords(user);
    return [...institutionSeed.districts, { id: null, name: TOPICS_UNASSIGNED_NAME }].map(
      (area) => {
        const items = records.filter((record) => record.districtId === area.id);
        return {
          ...area,
          equipmentCount: items.length,
          organizationCount: new Set(items.map(({ item }) => item.organizationId)).size,
          activeCount: items.filter(({ item }) => item.status === 'repairing').length,
          unreadCount: items.filter(({ unread }) => unread).length,
        };
      },
    );
  }

  async topicOrganizations(
    user: User,
    districtId: string | null,
    page: number,
    query: string,
  ): Promise<TopicOrganizationPage> {
    const byId = new Map<string | null, TopicOrganization>();
    for (const { item, districtId: area, organizationName, unread } of this.topicRecords(user)) {
      if (area !== districtId) continue;
      const name = organizationName || TOPICS_NO_ORGANIZATION_NAME;
      if (!normalizeOrganizationName(name).includes(normalizeOrganizationName(query))) continue;
      const org = byId.get(item.organizationId) ?? {
        id: item.organizationId,
        name,
        equipmentCount: 0,
        unreadCount: 0,
        latestAt: '',
      };
      org.equipmentCount++;
      if (unread) org.unreadCount++;
      if (item.updatedAt > org.latestAt) org.latestAt = item.updatedAt;
      byId.set(org.id, org);
    }
    const sorted = [...byId.values()].sort(
      (a, b) => b.latestAt.localeCompare(a.latestAt) || (a.id ?? '').localeCompare(b.id ?? ''),
    );
    return {
      items: sorted.slice((page - 1) * TOPIC_GROUP_PAGE_SIZE, page * TOPIC_GROUP_PAGE_SIZE),
      nextPage: sorted.length > page * TOPIC_GROUP_PAGE_SIZE ? page + 1 : null,
    };
  }

  async topicMessages(
    user: User,
    { scope, before, search, status, contract, limit }: TopicMessageQuery,
  ): Promise<TopicMessagePage> {
    const query = normalizeSearch(search);
    const rows = this.topicRecords(user)
      .filter(
        ({ item, districtId }) =>
          (!scope ||
            (districtId === scope.districtId &&
              (scope.organizationId === undefined ||
                item.organizationId === scope.organizationId))) &&
          (!status || item.status === status) &&
          (!contract || Boolean(this.topicContractPreview(item.id)) === (contract === 'issued')) &&
          (!before || Number(item.orderNumber) < Number(before)) &&
          (!query ||
            normalizeSearch(
              [
                item.name,
                item.serialNumber,
                item.ownerName,
                item.phone,
                item.shortId,
                ...item.accessories,
                item.orderNumber,
              ].join(' '),
            ).includes(query)),
      )
      .sort((a, b) => Number(b.item.orderNumber) - Number(a.item.orderNumber));
    const items = rows.slice(0, limit).map(({ item, districtId, organizationName, unread }) => ({
      id: item.id,
      name: item.name,
      serialNumber: item.serialNumber,
      version: item.version,
      orderNumber: item.orderNumber,
      organizationId: item.organizationId,
      districtId,
      organizationName,
      status: item.status,
      issue: item.issue.slice(0, TOPICS_PREVIEW_TEXT_LIMIT),
      repairNote: (item.repairNote ?? '').slice(0, TOPICS_PREVIEW_TEXT_LIMIT),
      photoUrl: item.photoUrl,
      receiptUrl: item.receiptUrl,
      returnedAt: item.returnedAt,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      unread,
      modelAi: item.modelAi ?? null,
      descriptionAi: item.descriptionAi ?? null,
      aiStatus: item.aiStatus ?? 'none',
      aiUpdatedAt: item.aiUpdatedAt ?? null,
      aiSource: item.aiSource ?? null,
      aiActorId: item.aiActorId ?? null,
      aiActorName: item.aiActorName ?? null,
      aiActorPhone: item.aiActorPhone ?? null,
      aiClientId: item.aiClientId ?? null,
      aiClientName: item.aiClientName ?? null,
      aiReviewerId: item.aiReviewerId ?? null,
      aiReviewerName: item.aiReviewerName ?? null,
      aiReviewerPhone: item.aiReviewerPhone ?? null,
      contract: this.topicContractPreview(item.id),
    }));
    return { items, before: rows.length > limit ? (items.at(-1)?.orderNumber ?? null) : null };
  }

  private topicContractPreview(equipmentId: string) {
    const contract = this.data.topicContracts?.[equipmentId];
    return contract
      ? contractResult({ ...contract, note: contract.note.slice(0, TOPICS_PREVIEW_TEXT_LIMIT) })
      : null;
  }

  async getTopicContract(workspaceId: string, equipmentId: string) {
    this.inWorkspace(workspaceId);
    const active = this.data.equipment.some(
      (item) => item.id === equipmentId && !item.deletedAt && !item.archivedAt,
    );
    return active ? contractResult(this.data.topicContracts?.[equipmentId]) : null;
  }

  async saveTopicContract(
    workspaceId: string,
    equipmentId: string,
    input: { issued: boolean; note?: string; correct?: boolean },
    actor?: User,
    _meta?: AuditMeta,
  ) {
    this.inWorkspace(workspaceId);
    assert(
      !actor || actor.role === 'admin',
      403,
      'Shartnoma berish yoki tuzatish faqat administrator uchun.',
      'FORBIDDEN',
    );
    assert(
      this.data.equipment.some(
        (item) => item.id === equipmentId && !item.deletedAt && !item.archivedAt,
      ),
      404,
      'Qurilma topilmadi',
      'NOT_FOUND',
    );
    const contracts = (this.data.topicContracts ??= {});
    const previous = contracts[equipmentId];
    if (input.issued) {
      const fresh = input.correct === true || !previous;
      contracts[equipmentId] = {
        issuedAt: fresh ? new Date().toISOString() : previous.issuedAt,
        note: input.note ?? '',
        issuedById: fresh ? (actor?.id ?? null) : (previous.issuedById ?? null),
        issuedByName: fresh ? (actor?.fullName ?? null) : (previous.issuedByName ?? null),
        issuedByPhone: fresh ? (actor?.phone ?? null) : (previous.issuedByPhone ?? null),
        updatedById: actor?.id ?? previous.updatedById ?? null,
        updatedByName: actor?.fullName ?? previous.updatedByName ?? null,
        updatedAt: actor || input.correct ? new Date().toISOString() : (previous.updatedAt ?? null),
      };
    } else delete contracts[equipmentId];
    this.dirty = true;
    return contractResult(contracts[equipmentId]);
  }

  async markTopicRead(user: User, equipmentId: string, version: number) {
    this.inWorkspace(user.workspaceId);
    const record = this.data.equipment.find(
      (item) => item.id === equipmentId && !item.deletedAt && !item.archivedAt,
    );
    if (!record) return;
    this.data.topicReads ??= {};
    const reads = (this.data.topicReads[user.id] ??= {});
    const seen = Math.min(version, record.version);
    if ((reads[equipmentId] ?? 0) < seen) {
      reads[equipmentId] = seen;
      this.dirty = true;
    }
  }

  async markTopicScopeRead(user: User, scope: TopicScope, through: string) {
    const pending = this.topicRecords(user).filter(
      ({ item, districtId, unread }) =>
        unread &&
        districtId === scope.districtId &&
        item.organizationId === scope.organizationId &&
        item.updatedAt <= through,
    );
    if (!pending.length) return 0;
    this.data.topicReads ??= {};
    const reads = (this.data.topicReads[user.id] ??= {});
    for (const { item } of pending) reads[item.id] = item.version;
    this.dirty = true;
    return pending.length;
  }

  async summary(workspaceId: string) {
    this.inWorkspace(workspaceId);
    const items = this.data.equipment.filter((e) => !e.deletedAt && !e.archivedAt);
    const now = new Date();
    const day = (s: string) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tashkent',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(s));
    const daily = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now);
      d.setDate(d.getDate() - 6 + i);
      const date = day(d.toISOString());
      return {
        date,
        received: items.filter((e) => day(e.createdAt) === date).length,
        returned: items.filter((e) => e.returnedAt && day(e.returnedAt) === date).length,
      };
    });
    return {
      total: items.length,
      repairing: items.filter((e) => e.status === 'repairing').length,
      ready: items.filter((e) => e.status === 'ready').length,
      unrepaired: items.filter((e) => e.status === 'unrepaired').length,
      returned: items.filter((e) => e.status === 'returned').length,
      thisMonth: items.filter(
        (e) => day(e.createdAt).slice(0, 7) === day(now.toISOString()).slice(0, 7),
      ).length,
      weekReceived: daily.reduce((a, d) => a + d.received, 0),
      weekReturned: daily.reduce((a, d) => a + d.returned, 0),
      daily,
    };
  }
  async activity(workspaceId: string) {
    this.inWorkspace(workspaceId);
    this.purgeExpiredLogs();
    const since = Date.now() - ACTIVITY_WINDOW_MS;
    return this.data.logs
      .filter(
        (log) =>
          new Date(log.createdAt).getTime() >= since &&
          this.data.equipment.some(
            (e) => e.id === log.equipmentId && !e.deletedAt && !e.archivedAt,
          ),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 12)
      .map((log) => this.enrichLog(log));
  }
  async workers(workspaceId: string) {
    this.inWorkspace(workspaceId);
    return this.data.users.filter((user) => !user.deletedAt).map(safeUser);
  }
  async createWorker(
    workspaceId: string,
    input: { fullName: string; phone: string; role: 'admin' | 'worker'; passwordHash: string },
  ) {
    this.inWorkspace(workspaceId);
    assert(
      !this.data.users.some((u) => u.phone === input.phone),
      409,
      'Telefon raqami ro‘yxatdan o‘tgan',
    );
    const u: UserCredential = {
      ...input,
      id: crypto.randomUUID(),
      workspaceId,
      avatarUrl: null,
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.data.users.push(u);
    this.changed();
    return safeUser(u);
  }
  async updateWorker(user: User, id: string, active: boolean) {
    this.inWorkspace(user.workspaceId);
    const u = this.data.users.find((u) => u.id === id && !u.deletedAt);
    assert(u, 404, 'Xodim topilmadi');
    assert(id !== user.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    u.active = active;
    if (!active) this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
    this.changed();
  }
  async resetWorkerPassword(user: User, id: string, passwordHash: string) {
    this.inWorkspace(user.workspaceId);
    assert(id !== user.id, 400, 'O‘z parolini profil sozlamalarida o‘zgartiring');
    const target = this.data.users.find(
      (item) =>
        item.id === id && item.workspaceId === user.workspaceId && !item.deletedAt,
    );
    assert(target, 404, 'Xodim topilmadi');
    assert(target.role === 'worker', 403, 'Faqat xodim parolini o‘zgartirish mumkin', 'FORBIDDEN');
    target.passwordHash = passwordHash;
    this.data.sessions = this.data.sessions.filter((session) => session.userId !== id);
    this.dirty = true;
  }

  async deleteWorker(user: User, id: string) {
    this.inWorkspace(user.workspaceId);
    assert(id !== user.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    const index = this.data.users.findIndex((u) => u.id === id && !u.deletedAt);
    assert(index !== -1, 404, 'Xodim topilmadi');
    const worker = this.data.users[index];
    if (worker.role === 'admin' && worker.active)
      assert(
        this.data.users.some((u) => u.id !== id && !u.deletedAt && u.role === 'admin' && u.active),
        409,
        'Oxirgi administratorni o‘chirish mumkin emas',
        'LAST_ADMIN',
      );
    this.data.users.splice(index, 1);
    this.data.sessions = this.data.sessions.filter((session) => session.userId !== id);
    this.changed();
  }
  async updateProfile(
    user: User,
    input: { fullName: string; phone: string; avatarId?: string | null },
  ) {
    const u = this.data.users.find((u) => u.id === user.id);
    assert(u, 404, 'Foydalanuvchi topilmadi');
    assert(
      !this.data.users.some((v) => v.id !== u.id && v.phone === input.phone),
      409,
      'Telefon raqami ro‘yxatdan o‘tgan',
    );
    u.fullName = input.fullName;
    u.phone = input.phone;
    if (input.avatarId !== undefined)
      u.avatarUrl = (() => {
        const image = this.upload(input.avatarId, user.workspaceId, 'avatar');
        return image?.path ?? image?.url ?? null;
      })();
    this.changed();
    return safeUser(u);
  }
  async updatePassword(userId: string, passwordHash: string) {
    const u = this.data.users.find((u) => u.id === userId);
    assert(u, 404, 'Foydalanuvchi topilmadi');
    u.passwordHash = passwordHash;
    this.dirty = true;
  }

  async saveUpload(upload: Upload) {
    this.data.uploads.push(upload);
    this.dirty = true;
  }
  async getUpload(workspaceId: string, id: string) {
    return this.data.uploads.find((u) => u.workspaceId === workspaceId && u.id === id) ?? null;
  }
  async exportPage(
    workspaceId: string,
    cursor: string | null,
    snapshot: string,
    filter: ExportFilter = {},
  ) {
    this.inWorkspace(workspaceId);
    const items = this.data.equipment
      .filter(
        (e) =>
          !e.deletedAt &&
          !e.archivedAt &&
          e.createdAt <= snapshot &&
          (!filter.status || e.status === filter.status) &&
          (!filter.from || e.createdAt >= filter.from) &&
          (!filter.to || e.createdAt < filter.to) &&
          (!cursor || Number(e.orderNumber) < Number(cursor)),
      )
      .sort((a, b) => Number(b.orderNumber) - Number(a.orderNumber));
    return {
      items: items.slice(0, 250).map((e) => this.enrich(e)),
      nextCursor: items.length > 250 ? items[249].orderNumber : null,
      snapshot,
    };
  }
}
const globalDemo = globalThis as typeof globalThis & { __xoltDemoQueue?: Promise<unknown> };
export async function withDemoRepository<T>(fn: (repo: Repository) => Promise<T>): Promise<T> {
  const work = async () => {
    await mkdir(path.dirname(file), { recursive: true });
    let data: DemoData;
    try {
      data = JSON.parse(await readFile(file, 'utf8'));
      // Older local demo files predate these workspace settings.
      data.spareParts ??= demoSpareParts();
      data.workspace.voiceAssistantEnabled ??= false;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      data = await seed();
      await writeFile(file, JSON.stringify(data));
    }
    const repo = new DemoRepository(data);
    const result = await fn(repo);
    if (repo.dirty) {
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(data));
      const { rename } = await import('node:fs/promises');
      await rename(tmp, file);
    }
    return result;
  };
  const task = (globalDemo.__xoltDemoQueue ?? Promise.resolve()).then(work, work);
  globalDemo.__xoltDemoQueue = task.catch(() => undefined);
  return task;
}
