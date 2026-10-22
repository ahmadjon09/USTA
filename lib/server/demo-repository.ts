import 'server-only';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Repository } from './repository';
import type {
  Equipment,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentStatus,
  ListQuery,
  Organization,
  RepairLog,
  Upload,
  User,
  UserCredential,
  Workspace,
} from '@/lib/types';
import { inferKind, publicRecord } from '@/lib/utils';
import { hashPassword } from './password';
import { assert } from './errors';
import { randomId, shortId } from './ids';
interface DemoData {
  workspace: Workspace;
  users: UserCredential[];
  equipment: Equipment[];
  organizations: Organization[];
  logs: RepairLog[];
  uploads: Upload[];
  sessions: { id: string; userId: string; expiresAt: string }[];
  lastOrder: number;
}
export const DEMO_ADMIN_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';
const file = path.join(process.cwd(), '.data', 'demo.json');
const safeUser = (u: UserCredential): User => {
  const { passwordHash: _hash, ...rest } = u;
  return rest;
};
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
  const organizations = [
    'Texnomart',
    'Artel Electronics',
    'IT Park',
    'Najot Ta’lim',
    'Mediapark',
    'AKFA Group',
  ].map((name) => ({ id: crypto.randomUUID(), name, equipmentCount: 0 }));
  const devices = [
    'iPhone 13 Pro',
    'HP LaserJet Pro M404',
    'MacBook Air M1',
    'Samsung Galaxy A54',
    'Epson EcoTank L3150',
    'Lenovo IdeaPad 3',
    'Artel 32AH90G',
    'Xiaomi Redmi Note 12',
    'Canon imageRUNNER 2206',
    'Asus VivoBook 15',
    'Bosch Serie 4',
    'Dell UltraSharp 24',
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
    'Ekran yonmayapti, quvvat olganda ham tasvir yo‘q.',
    'Chop etishda qog‘oz tiqilib qoladi.',
    'Qizib ketmoqda, batareya tez tugaydi.',
    'Quvvatlash porti ishlamayapti.',
    'Rangli chop etishda chiziqlar paydo bo‘ladi.',
    'Klaviaturaning ayrim tugmalari ishlamayapti.',
  ];
  const statuses: EquipmentStatus[] = [
    'repairing',
    'ready',
    'repairing',
    'returned',
    'ready',
    'returned',
    'returned',
    'repairing',
    'returned',
    'ready',
    'returned',
    'returned',
  ];
  const equipment: Equipment[] = Array.from({ length: 36 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - Math.floor(i * 0.54));
    d.setHours(9 + (i % 7), 15 + (i % 40), 0, 0);
    if (d > now) d.setTime(now.getTime() - (i + 1) * 60000);
    const createdAt = d.toISOString();
    const status = statuses[i % statuses.length];
    const changed = new Date(
      Math.min(now.getTime() - 60000, d.getTime() + 4 * 3600000),
    ).toISOString();
    const organization = i % 7 === 6 ? null : organizations[i % organizations.length];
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
      issue: issues[i % issues.length],
      status,
      kind: inferKind(name),
      photoId: null,
      photoUrl: null,
      receiptId: null,
      receiptUrl: null,
      breakdownAt: new Date(d.getTime() - 86400000).toISOString(),
      createdAt,
      updatedAt: changed,
      repairedAt: status !== 'repairing' ? changed : null,
      returnedAt: status === 'returned' ? changed : null,
      version: 1,
      createdByName: users[i % 4].fullName,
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
        action: 'status_changed',
        fromStatus: 'repairing',
        toStatus: e.status,
        createdAt: e.updatedAt,
        changes: { status: e.status },
      });
    return logs;
  });
  return {
    workspace: {
      id: DEMO_WORKSPACE_ID,
      name: 'Xolt servis markazi',
      city: 'Toshkent',
      requireHandoverPhoto: false,
      dataVersion: 1,
    },
    users,
    equipment,
    organizations,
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
  private enrich(e: Equipment): Equipment {
    return {
      ...e,
      organizationName: this.data.organizations.find((o) => o.id === e.organizationId)?.name ?? '',
      logs: undefined,
    };
  }
  private organization(name: string) {
    if (!name.trim()) return null;
    let org = this.data.organizations.find(
      (o) => o.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
    );
    if (!org) {
      org = { id: crypto.randomUUID(), name: name.trim(), equipmentCount: 0 };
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
    return { ...this.data.workspace };
  }
  async updateWorkspace(id: string, input: Omit<Workspace, 'id' | 'dataVersion'>) {
    this.inWorkspace(id);
    Object.assign(this.data.workspace, input);
    this.changed();
    return { ...this.data.workspace };
  }
  async userByPhone(phone: string) {
    return this.data.users.find((u) => u.phone === phone) ?? null;
  }
  async getUser(id: string) {
    const u = this.data.users.find((u) => u.id === id);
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
    const q = (query.search ?? '').toLowerCase();
    const items = this.data.equipment
      .map((e) => this.enrich(e))
      .filter(
        (e) =>
          (!query.status || e.status === query.status) &&
          (!q ||
            [
              e.name,
              e.serialNumber,
              e.ownerName,
              e.phone,
              e.organizationName,
              e.orderNumber,
              e.shortId,
            ].some((v) => v.toLowerCase().includes(q))),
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
  async getEquipment(workspaceId: string, id: string) {
    this.inWorkspace(workspaceId);
    const e = this.data.equipment.find((e) => e.id === id);
    if (!e) return null;
    return {
      ...this.enrich(e),
      logs: this.data.logs
        .filter((l) => l.equipmentId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    };
  }
  async findByCode(workspaceId: string, code: string) {
    this.inWorkspace(workspaceId);
    const e = this.data.equipment.find((e) =>
      [e.shortId, e.publicToken, e.orderNumber, e.id].includes(code),
    );
    return e ? this.getEquipment(workspaceId, e.id) : null;
  }
  async publicEquipment(token: string) {
    const e = this.data.equipment.find((e) => e.publicToken === token);
    return e
      ? {
          ...publicRecord(e, this.data.workspace.name),
          photoUrl: e.photoId ? `/api/public/${token}/photo` : null,
          id: e.id,
          workspaceId: this.data.workspace.id,
        }
      : null;
  }
  async publicPhotoUpload(token: string) {
    const e = this.data.equipment.find((e) => e.publicToken === token);
    if (!e?.photoId) return null;
    return (
      this.data.uploads.find(
        (u) => u.workspaceId === this.data.workspace.id && u.id === e.photoId,
      ) ?? null
    );
  }
  async createEquipment(user: User, input: EquipmentInput) {
    this.inWorkspace(user.workspaceId);
    const org = this.organization(input.organizationName);
    const photo = this.upload(input.photoId, user.workspaceId, 'equipment');
    const now = new Date().toISOString();
    const e: Equipment = {
      ...input,
      id: crypto.randomUUID(),
      shortId: shortId(),
      publicToken: randomId(),
      orderNumber: String(++this.data.lastOrder).padStart(6, '0'),
      organizationId: org?.id ?? null,
      organizationName: org?.name ?? '',
      status: 'repairing',
      kind: input.kind ?? inferKind(input.name),
      photoUrl: photo?.path ?? photo?.url ?? null,
      receiptId: null,
      receiptUrl: null,
      breakdownAt: input.breakdownAt ?? now,
      createdAt: now,
      updatedAt: now,
      repairedAt: null,
      returnedAt: null,
      version: 1,
      createdByName: user.fullName,
    };
    this.data.equipment.push(e);
    this.log(user, e, 'created', null, {});
    this.changed();
    return this.enrich(e);
  }
  private log(
    user: User,
    e: Equipment,
    action: RepairLog['action'],
    fromStatus: EquipmentStatus | null,
    changes: Record<string, unknown>,
  ) {
    this.data.logs.push({
      id: crypto.randomUUID(),
      equipmentId: e.id,
      equipmentName: e.name,
      orderNumber: e.orderNumber,
      actorName: user.fullName,
      action,
      fromStatus,
      toStatus: e.status,
      createdAt: new Date().toISOString(),
      changes,
    });
  }
  async updateEquipment(user: User, id: string, input: EquipmentUpdate) {
    this.inWorkspace(user.workspaceId);
    const e = this.data.equipment.find((e) => e.id === id);
    assert(e, 404, 'Qurilma topilmadi');
    assert(
      e.version === input.version,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    const before = { ...e };
    const status = input.status ?? e.status;
    const receiptId = input.receiptId === undefined ? e.receiptId : input.receiptId;
    const receipt = this.upload(receiptId, user.workspaceId, 'receipt');
    assert(
      !(status === 'returned' && this.data.workspace.requireHandoverPhoto && !receipt),
      400,
      'Topshirish rasmi majburiy',
    );
    let photo: Upload | null = null;
    if (input.photoId !== undefined)
      photo = this.upload(input.photoId, user.workspaceId, 'equipment');
    const {
      version: _version,
      organizationName,
      photoId,
      receiptId: _receiptId,
      status: _status,
      ...fields
    } = input;
    Object.assign(e, fields);
    if (organizationName !== undefined) {
      const org = this.organization(organizationName);
      e.organizationId = org?.id ?? null;
      e.organizationName = org?.name ?? '';
    }
    if (photoId !== undefined) {
      e.photoId = photoId;
      e.photoUrl = photo?.path ?? photo?.url ?? null;
    }
    if (input.name) e.kind = input.kind ?? inferKind(input.name);
    const now = new Date().toISOString();
    e.status = status;
    e.receiptId = receiptId ?? null;
    e.receiptUrl = receipt?.path ?? receipt?.url ?? null;
    e.updatedAt = now;
    e.version++;
    if (status === 'repairing') {
      e.repairedAt = null;
      e.returnedAt = null;
    } else {
      e.repairedAt = e.repairedAt ?? now;
      e.returnedAt = status === 'returned' ? (e.returnedAt ?? now) : null;
    }
    const changes = Object.fromEntries(
      Object.entries(e)
        .filter(
          ([k, v]) =>
            !['version', 'updatedAt', 'logs'].includes(k) &&
            JSON.stringify(v) !== JSON.stringify(before[k as keyof Equipment]),
        )
        .map(([k, v]) => [k, { from: before[k as keyof Equipment], to: v }]),
    );
    this.log(
      user,
      e,
      status !== before.status ? 'status_changed' : 'updated',
      before.status,
      changes,
    );
    this.changed();
    return this.getEquipment(user.workspaceId, id) as Promise<Equipment>;
  }
  async organizations(workspaceId: string, query = '') {
    this.inWorkspace(workspaceId);
    return this.data.organizations
      .map((o) => ({
        ...o,
        equipmentCount: this.data.equipment.filter((e) => e.organizationId === o.id).length,
      }))
      .filter((o) => o.equipmentCount > 0 && o.name.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => b.equipmentCount - a.equipmentCount)
      .slice(0, 100);
  }
  async renameOrganization(workspaceId: string, id: string, name: string) {
    this.inWorkspace(workspaceId);
    const org = this.data.organizations.find((o) => o.id === id);
    assert(org, 404, 'Tashkilot topilmadi');
    assert(
      !this.data.organizations.some(
        (o) => o.id !== id && o.name.toLowerCase() === name.toLowerCase(),
      ),
      409,
      'Bu tashkilot mavjud',
    );
    org.name = name;
    this.changed();
  }
  async phoneSuggestions(workspaceId: string, query: string) {
    this.inWorkspace(workspaceId);
    return [...new Set(this.data.equipment.map((e) => e.phone))]
      .filter((p) => p.includes(query.replace(/[^\d+]/g, '')))
      .slice(0, 8);
  }
  async summary(workspaceId: string) {
    this.inWorkspace(workspaceId);
    const items = this.data.equipment;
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
    return this.data.logs
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 12);
  }
  async workers(workspaceId: string) {
    this.inWorkspace(workspaceId);
    return this.data.users.map(safeUser);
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
    const u = this.data.users.find((u) => u.id === id);
    assert(u, 404, 'Xodim topilmadi');
    assert(id !== user.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    u.active = active;
    if (!active) this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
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
  async exportPage(workspaceId: string, cursor: string | null, snapshot: string) {
    this.inWorkspace(workspaceId);
    const items = this.data.equipment
      .filter((e) => e.createdAt <= snapshot && (!cursor || Number(e.orderNumber) < Number(cursor)))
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
