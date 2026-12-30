import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { readMigration, readSchema, readSchemaUpTo } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { createD1Repository } from '@/lib/server/d1-repository';
import { bootstrap, initializeApp } from '@/lib/server/bootstrap';
import catalogSeed from '@/db/d1/seeds/equipment-catalog.json';
import institutionSeed from '@/db/d1/seeds/namangan-institutions.json';
import {
  indexOrganizationDirectory,
  organizationLookupKey,
  searchOrganizations,
} from '@/lib/organization-directory';
import { equipmentCatalogIndex } from '@/lib/equipment-catalog';
import { analyzeEquipmentCsv } from '@/lib/equipment-csv';
import type { D1Database } from '@/lib/server/env';
import type { Equipment, User } from '@/lib/types';
import { ACTIVITY_WINDOW_MS, creationDateRange, exportDateRange } from '@/lib/date-range';
import { STATISTICS_NAME_PAGE_SIZE } from '@/lib/admin-metrics';

// Integration tests against a real SQLite engine (Node's node:sqlite, through a
// small D1-compatible adapter) using the exact migration file that is deployed.
// No network, no Postgres, no mocks of the SQL layer.

const WORKSPACE_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const WORKSPACE_B = 'bbbbbbbb-1111-4111-8111-bbbbbbbbbbbb';
const ADMIN_A = 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1';
const ADMIN_B = 'b1b1b1b1-1111-4111-8111-b1b1b1b1b1b1';
const WORKER_A = 'a2a2a2a2-1111-4111-8111-a2a2a2a2a2a2';

let shim: ReturnType<typeof createD1Shim>;
let db: D1Database;
let repo: ReturnType<typeof createD1Repository>;
let adminA: User, adminB: User, workerA: User;

async function seed(database = db) {
  const now = new Date().toISOString();
  const statements = [
    `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at) VALUES
      ('${WORKSPACE_A}','Alpha servis','Toshkent',0,1,'${now}'),
      ('${WORKSPACE_B}','Beta servis','Samarqand',1,1,'${now}')`,
    `INSERT INTO workspace_counters(workspace_id,last_order) VALUES
      ('${WORKSPACE_A}',0),('${WORKSPACE_B}',0)`,
    `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at) VALUES
      ('${ADMIN_A}','${WORKSPACE_A}','Alpha Admin','+998901110001','x','admin',1,'${now}','${now}'),
      ('${ADMIN_B}','${WORKSPACE_B}','Beta Admin','+998901110002','x','admin',1,'${now}','${now}'),
      ('${WORKER_A}','${WORKSPACE_A}','Alpha Worker','+998901110003','x','worker',1,'${now}','${now}')`,
  ];
  for (const statement of statements) await database.prepare(statement).run();
}

const intake = (name = 'iPhone 13 Pro') => ({
  name,
  serialNumber: 'SN-' + Math.random().toString(36).slice(2, 8).toUpperCase(),
  ownerName: 'Akmal Karimov',
  phone: '+998901234567',
  organizationName: 'Texnomart',
  issue: 'Ekran yonmayapti',
  photoId: null,
});

async function addUpload(kind: 'equipment' | 'receipt' | 'avatar') {
  const id = crypto.randomUUID();
  await repo.saveUpload({
    id,
    workspaceId: WORKSPACE_A,
    ownerId: ADMIN_A,
    kind,
    url: `https://i.ibb.co/local/${id}.jpg`,
    path: `/api/images/${id}`,
    mime: 'image/jpeg',
    size: 4,
    data: Buffer.from([1, 2, 3, 4]).toString('base64'),
  });
  return id;
}

describe('D1 repository (real SQLite via the node:sqlite D1 shim)', () => {
  beforeAll(async () => {
    shim = createD1Shim();
    db = shim.database;
    shim.apply(readSchema());
    await seed();
    repo = createD1Repository(db);
    adminA = (await repo.getUser(ADMIN_A))!;
    adminB = (await repo.getUser(ADMIN_B))!;
    workerA = (await repo.getUser(WORKER_A))!;
  });

  afterAll(async () => {
    shim.dispose();
  });

  it('keeps the signed-in app usable if migration 0012 has not run yet', async () => {
    const prior = createD1Shim();
    try {
      prior.apply(readSchemaUpTo('0012_equipment_catalog.sql'));
      prior.raw
        .prepare('INSERT INTO workspaces(id,name,city,created_at) VALUES(?,?,?,?)')
        .run(WORKSPACE_A, 'Alpha servis', 'Toshkent', new Date().toISOString());
      const initial = await initializeApp(createD1Repository(prior.database), workerA);
      expect(initial.data.workspace.id).toBe(WORKSPACE_A);
      expect(initial.data.workspace.voiceAssistantEnabled).toBe(false);
      expect(initial.catalog).toEqual([]);
      expect(initial.organizationDirectory).toEqual({ districts: [], institutions: [], saved: [] });
    } finally {
      prior.dispose();
    }
  });

  it('keeps public QR reads available before the archive migration', async () => {
    const prior = createD1Shim();
    try {
      prior.apply(readSchemaUpTo('0019_equipment_archive.sql'));
      await seed(prior.database);
      const olderRepo = createD1Repository(prior.database);
      const admin = (await olderRepo.getUser(ADMIN_A))!;
      const device = await olderRepo.createEquipment(admin, intake('Pre-archive QR device'));
      expect((await olderRepo.publicEquipment(device.publicToken))?.id).toBe(device.id);
      await expect(
        olderRepo.updateEquipment(admin, device.id, { version: device.version, archived: true }),
      ).rejects.toMatchObject({ code: 'ARCHIVE_MIGRATION_REQUIRED' });
    } finally {
      prior.dispose();
    }
  });

  it('treats pre-0017 workspaces as disabled and requires the migration to enable AI', async () => {
    const prior = createD1Shim();
    try {
      prior.apply(readSchemaUpTo('0017_voice_assistant_enabled.sql'));
      await seed(prior.database);
      const olderRepo = createD1Repository(prior.database);
      const current = await olderRepo.getWorkspace(WORKSPACE_A);
      expect(current.voiceAssistantEnabled).toBe(false);
      await expect(
        olderRepo.updateWorkspace(WORKSPACE_A, {
          name: current.name,
          city: current.city,
          requireHandoverPhoto: current.requireHandoverPhoto,
          voiceAssistantEnabled: true,
        }),
      ).rejects.toMatchObject({ status: 503, code: 'VOICE_ASSISTANT_MIGRATION_REQUIRED' });
      const saved = await olderRepo.updateWorkspace(WORKSPACE_A, {
        name: current.name,
        city: current.city,
        requireHandoverPhoto: current.requireHandoverPhoto,
        voiceAssistantEnabled: false,
      });
      expect(saved.voiceAssistantEnabled).toBe(false);
    } finally {
      prior.dispose();
    }
  });

  it('loads the seeded catalog once on startup; refreshes and lookups stay off that table', async () => {
    const prepare = vi.spyOn(db, 'prepare');
    try {
      const initial = await initializeApp(repo, workerA);
      expect(initial.catalog).toEqual(catalogSeed);
      expect(initial.catalog).toHaveLength(180);
      expect(initial.data).not.toHaveProperty('catalog');
      const catalog = equipmentCatalogIndex(initial.catalog);
      expect(catalog.resolve(['рентген']).kind).toBe('matched');
      expect(analyzeEquipmentCsv('Name,Status\nUSI,ready', catalog).summary.matched).toBe(1);
      expect(analyzeEquipmentCsv('Name\nX-Ray machine', catalog).summary.matched).toBe(1);
      const refreshed = await bootstrap(repo, workerA);
      expect(refreshed).not.toHaveProperty('catalog');
      expect(
        prepare.mock.calls.filter(([sql]) => sql.includes('FROM equipment_catalog')),
      ).toHaveLength(1);
    } finally {
      prepare.mockRestore();
    }
  });

  it('loads the Namangan directory once on signed-in startup, not during refresh or filtering', async () => {
    const prepare = vi.spyOn(db, 'prepare');
    try {
      const initial = await initializeApp(repo, workerA);
      expect(initial.organizationDirectory).toEqual({ ...institutionSeed, saved: [] });
      expect(initial.organizationDirectory.districts).toHaveLength(14);
      expect(initial.organizationDirectory.institutions).toHaveLength(260);
      const { groups } = indexOrganizationDirectory(initial.organizationDirectory);
      expect(searchOrganizations(groups.get('chortoq-tumani')!, '51 oп')[0]?.id).toBe('NAM-002');
      expect(searchOrganizations(groups.get('chust-tumani')!, 'Chortoq')).toEqual([]);
      const refreshed = await bootstrap(repo, workerA);
      expect(refreshed).not.toHaveProperty('organizationDirectory');
      expect(
        prepare.mock.calls.filter(([sql]) => sql.includes('FROM service_districts')),
      ).toHaveLength(1);
      expect(
        prepare.mock.calls.filter(([sql]) => sql.includes('ORDER BY o.name COLLATE NOCASE,o.id')),
      ).toHaveLength(1);
    } finally {
      prepare.mockRestore();
    }
  });

  it('adds district scoping to a populated database without breaking legacy links or pre-migration intake', async () => {
    const prior = createD1Shim();
    try {
      const migration = '0013_namangan_institutions.sql';
      prior.apply(readSchemaUpTo(migration));
      await seed(prior.database);
      const before = createD1Repository(prior.database);
      const legacy = await before.createEquipment(workerA, intake('Legacy device'));
      expect(
        await before.updateOrganization(WORKSPACE_A, legacy.organizationId!, {
          name: 'Legacy Clinic',
        }),
      ).toMatchObject({ name: 'Legacy Clinic', districtId: null });
      await expect(
        before.updateOrganization(WORKSPACE_A, legacy.organizationId!, {
          name: 'Legacy Clinic',
          districtId: null,
        }),
      ).resolves.toMatchObject({ districtId: null });
      await expect(
        before.updateOrganization(WORKSPACE_A, legacy.organizationId!, {
          name: 'Legacy Clinic',
          districtId: 'norin-tumani',
        }),
      ).rejects.toMatchObject({ status: 503, code: 'DIRECTORY_NOT_AVAILABLE' });
      const app = await initializeApp(before, workerA);
      expect(app.organizationDirectory.districts).toEqual([]);
      expect(app.organizationDirectory.saved).toEqual([
        { id: legacy.organizationId, name: 'Legacy Clinic', districtId: null },
      ]);
      expect(app.data.equipment.items[0]).toMatchObject({
        organizationName: 'Legacy Clinic',
        organizationDistrictId: null,
      });

      prior.apply(readMigration(migration));
      const after = createD1Repository(prior.database);
      expect(prior.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(await after.getEquipment(WORKSPACE_A, legacy.id)).toMatchObject({
        organizationName: 'Legacy Clinic',
        organizationId: legacy.organizationId,
        organizationDistrictId: null,
        logs: [{ action: 'created' }],
      });
      const modern = await after.createEquipment(workerA, {
        ...intake('Namangan device'),
        organizationName: 'Legacy Clinic',
        organizationDistrictId: 'norin-tumani',
      });
      expect(modern.organizationId).not.toBe(legacy.organizationId);
      expect(await after.getEquipment(WORKSPACE_A, legacy.id)).toMatchObject({
        organizationId: legacy.organizationId,
      });
    } finally {
      prior.dispose();
    }
  });

  it('allocates sequential order numbers and writes the first audit entry', async () => {
    const first = await repo.createEquipment(adminA, intake());
    const second = await repo.createEquipment(adminA, intake('MacBook Air M1'));
    expect(first.orderNumber).toBe('000001');
    expect(second.orderNumber).toBe('000002');
    expect(first.publicToken).toHaveLength(32);
    expect(first.shortId).toHaveLength(10);
    expect(first.logs?.[0]).toMatchObject({ action: 'created', toStatus: 'repairing' });
    const workspaceA = await repo.getWorkspace(WORKSPACE_A);
    expect(workspaceA.dataVersion).toBeGreaterThan(1);
  });

  it('keeps printable placeholders, the accepting staff member and the repair note', async () => {
    const created = await repo.createEquipment(adminA, {
      ...intake('Bosch Serie 4'),
      serialNumber: '',
      ownerName: '',
    });
    // Empty intake fields still produce a printable label.
    expect(created.serialNumber).toBe('xxxxxxxx');
    expect(created.ownerName).toBe('####');
    // The signed-in user is recorded automatically as "accepted by".
    expect(created.createdById).toBe(ADMIN_A);
    expect(created.createdByName).toBe('Alpha Admin');
    expect(created.createdByPhone).toBe('+998901110001');
    expect(created.repairNote).toBe('');

    // The customer page exposes the accepting staff member (no upload ids).
    const publicView = await repo.publicEquipment(created.publicToken);
    expect(publicView?.acceptedBy).toEqual({
      fullName: 'Alpha Admin',
      phone: '+998901110001',
      avatarUrl: null,
    });

    const updated = await repo.updateEquipment(adminA, created.id, {
      version: created.version,
      status: 'ready',
      repairNote: '  Ekran moduli almashtirildi  ',
    });
    expect(updated.repairNote).toBe('Ekran moduli almashtirildi');
    expect(updated.repairedAt).toBeTruthy();
  });

  it('rejects a stale version and leaves history untouched', async () => {
    const created = await repo.createEquipment(adminA, intake('HP LaserJet'));
    const updated = await repo.updateEquipment(workerA, created.id, {
      version: created.version,
      status: 'ready',
    });
    expect(updated.status).toBe('ready');
    expect(updated.version).toBe(created.version + 1);
    const before = updated.logs!.length;
    await expect(
      repo.updateEquipment(workerA, created.id, { version: created.version, status: 'returned' }),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    const after = await repo.getEquipment(WORKSPACE_A, created.id);
    expect(after!.version).toBe(updated.version);
    expect(after!.status).toBe('ready');
    expect(after!.logs!.length).toBe(before);
  });

  it('records a status change with the previous status', async () => {
    const created = await repo.createEquipment(adminA, intake('Samsung Galaxy A54'));
    const returned = await repo.updateEquipment(adminA, created.id, {
      version: created.version,
      status: 'returned',
    });
    // Workspace A does not require a handover photo.
    expect(returned.status).toBe('returned');
    expect(returned.returnedAt).toBeTruthy();
    const latest = returned.logs![0];
    expect(latest).toMatchObject({
      action: 'status_changed',
      fromStatus: 'repairing',
      toStatus: 'returned',
    });
    expect(latest.changes).toMatchObject({ after: { status: 'returned' } });
  });

  it('closes the repair stage as "Tuzatilmadi", hands the device over and can reopen it', async () => {
    const created = await repo.createEquipment(adminA, intake('Artel AH-12'));

    const unrepaired = await repo.updateEquipment(workerA, created.id, {
      version: created.version,
      status: 'unrepaired',
      repairNote: '  Plata kuygan, ehtiyot qism topilmadi.  ',
    });
    expect(unrepaired.status).toBe('unrepaired');
    expect(unrepaired.unrepairedAt).toBeTruthy();
    // Never a repaired date: the device was not fixed, so the printed report and
    // the customer page cannot claim otherwise.
    expect(unrepaired.repairedAt).toBeNull();
    expect(unrepaired.returnedAt).toBeNull();
    expect(unrepaired.repairNote).toBe('Plata kuygan, ehtiyot qism topilmadi.');
    expect(unrepaired.logs![0]).toMatchObject({
      action: 'status_changed',
      fromStatus: 'repairing',
      toStatus: 'unrepaired',
    });
    expect(unrepaired.logs![0].changes).toMatchObject({ after: { status: 'unrepaired' } });

    // The customer page shows the same outcome, through the public projection.
    const publicView = await repo.publicEquipment(created.publicToken);
    expect(publicView).toMatchObject({ status: 'unrepaired' });
    expect(publicView!.unrepairedAt).toBe(unrepaired.unrepairedAt);
    expect(publicView!.repairedAt).toBeNull();

    // It is a status of its own in the table filter, the export and the summary.
    const filtered = await repo.listEquipment(WORKSPACE_A, { status: 'unrepaired' });
    expect(filtered.items.map((item) => item.id)).toContain(created.id);
    const readyOnly = await repo.listEquipment(WORKSPACE_A, { status: 'ready' });
    expect(readyOnly.items.map((item) => item.id)).not.toContain(created.id);
    const summary = await repo.summary(WORKSPACE_A);
    expect(summary.unrepaired).toBe(filtered.total);
    const exported = await repo.exportPage(WORKSPACE_A, null, new Date().toISOString(), {
      status: 'unrepaired',
    });
    expect(exported.items.map((item) => item.id)).toContain(created.id);
    expect(exported.items.every((item) => item.status === 'unrepaired')).toBe(true);

    // Handing the device over keeps the negative outcome and its date.
    const returned = await repo.updateEquipment(workerA, created.id, {
      version: unrepaired.version,
      status: 'returned',
    });
    expect(returned.status).toBe('returned');
    expect(returned.unrepairedAt).toBe(unrepaired.unrepairedAt);
    expect(returned.repairedAt).toBeNull();
    expect(returned.returnedAt).toBeTruthy();

    // Reopening clears both stage dates, and fixing it later stamps only one.
    const reopened = await repo.updateEquipment(adminA, created.id, {
      version: returned.version,
      status: 'repairing',
    });
    expect(reopened).toMatchObject({ repairedAt: null, unrepairedAt: null, returnedAt: null });
    const fixed = await repo.updateEquipment(adminA, created.id, {
      version: reopened.version,
      status: 'ready',
    });
    expect(fixed.status).toBe('ready');
    expect(fixed.repairedAt).toBeTruthy();
    expect(fixed.unrepairedAt).toBeNull();
  });

  it('enforces the handover photo rule in the database for workspace B', async () => {
    await db
      .prepare('UPDATE workspaces SET require_handover_photo=1 WHERE id=?')
      .bind(WORKSPACE_B)
      .run();
    const created = await repo.createEquipment(adminB, intake('Canon printer'));
    await expect(
      repo.updateEquipment(adminB, created.id, { version: created.version, status: 'returned' }),
    ).rejects.toMatchObject({ status: 400 });
    const current = await repo.getEquipment(WORKSPACE_B, created.id);
    expect(current!.status).toBe('repairing');
    // The trigger is a second line of defence, not just the API check.
    await expect(
      db
        .prepare(`UPDATE equipment SET status='returned',repaired_at=?,returned_at=? WHERE id=?`)
        .bind(new Date().toISOString(), new Date().toISOString(), created.id)
        .run(),
    ).rejects.toThrow(/HANDOVER_PHOTO_REQUIRED/);
  });

  it('keeps repair log payload fields immutable while allowing TTL/hard-delete cleanup', async () => {
    const created = await repo.createEquipment(adminA, intake('Asus VivoBook'));
    const logId = created.logs![0].id;
    await expect(
      db.prepare('UPDATE repair_logs SET action=? WHERE id=?').bind('updated', logId).run(),
    ).rejects.toThrow(/REPAIR_HISTORY_APPEND_ONLY/);
  });

  it('refuses to deactivate or hard-delete the last active administrator', async () => {
    // The API also blocks self-deactivation; the database trigger is the
    // independent second line of defence checked here.
    await expect(
      db.prepare('UPDATE users SET is_active=0 WHERE id=?').bind(ADMIN_B).run(),
    ).rejects.toThrow(/LAST_ADMIN/);
    await expect(
      db.prepare("UPDATE users SET role='worker' WHERE id=?").bind(ADMIN_B).run(),
    ).rejects.toThrow(/LAST_ADMIN/);
    await expect(db.prepare('DELETE FROM users WHERE id=?').bind(ADMIN_B).run()).rejects.toThrow(
      /LAST_ADMIN/,
    );
    await expect(repo.updateWorker(adminA, ADMIN_A, false)).rejects.toMatchObject({ status: 400 });
    // A worker can be deactivated, and their sessions are dropped.
    await repo.createSession('session-a', WORKER_A, new Date(Date.now() + 3600_000).toISOString());
    expect(await repo.session('session-a')).not.toBeNull();
    await repo.updateWorker(adminA, WORKER_A, false);
    expect(await repo.session('session-a')).toBeNull();
    await repo.updateWorker(adminA, WORKER_A, true);
  });

  it('lets an admin reset a worker password and revoke only that worker’s sessions', async () => {
    const worker = await repo.createWorker(WORKSPACE_A, {
      fullName: 'Password Worker',
      phone: '+998901118888',
      role: 'worker',
      passwordHash: 'old-hash',
    });
    const future = new Date(Date.now() + 3600_000).toISOString();
    await repo.createSession('old-worker-session', worker.id, future);
    await repo.createSession('other-worker-session', WORKER_A, future);
    await repo.resetWorkerPassword(adminA, worker.id, 'new-hash');
    expect(await repo.session('old-worker-session')).toBeNull();
    expect(await repo.session('other-worker-session')).not.toBeNull();
    expect(
      (
        await db
          .prepare('SELECT password_hash FROM users WHERE id=?')
          .bind(worker.id)
          .first<{ password_hash: string }>()
      )?.password_hash,
    ).toBe('new-hash');
    const otherAdmin = await repo.createWorker(WORKSPACE_A, {
      fullName: 'Other Administrator',
      phone: '+998901117777',
      role: 'admin',
      passwordHash: 'admin-hash',
    });
    await expect(
      repo.resetWorkerPassword(adminA, otherAdmin.id, 'not-allowed'),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      repo.resetWorkerPassword(adminA, ADMIN_A, 'not-allowed'),
    ).rejects.toMatchObject({ status: 400 });
    await expect(repo.resetWorkerPassword(adminA, ADMIN_B, 'cross-workspace')).rejects.toMatchObject(
      { status: 404 },
    );
  });

  it('isolates workspaces', async () => {
    const created = await repo.createEquipment(adminA, intake('Dell UltraSharp'));
    expect(await repo.getEquipment(WORKSPACE_B, created.id)).toBeNull();
    await expect(
      repo.updateEquipment(adminB, created.id, { version: created.version, status: 'ready' }),
    ).rejects.toMatchObject({ status: 404 });
    const pageB = await repo.listEquipment(WORKSPACE_B, {});
    expect(pageB.items.some((item) => item.id === created.id)).toBe(false);
  });

  it('searches, filters, paginates and resolves codes', async () => {
    const created = await repo.createEquipment(adminA, {
      ...intake('Bosch Serie 4'),
      organizationName: 'Mediapark',
      ownerName: 'Nodira Usmonova',
    });
    const byName = await repo.listEquipment(WORKSPACE_A, { search: 'bosch' });
    expect(byName.items.map((i) => i.id)).toContain(created.id);
    const byOrg = await repo.listEquipment(WORKSPACE_A, { search: 'mediapark' });
    expect(byOrg.items.map((i) => i.id)).toContain(created.id);
    const byOrder = await repo.listEquipment(WORKSPACE_A, { search: created.orderNumber });
    expect(byOrder.items.map((i) => i.id)).toContain(created.id);
    const page = await repo.listEquipment(WORKSPACE_A, { page: 1, limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.total).toBeGreaterThan(2);
    const found = await repo.findByCode(WORKSPACE_A, created.shortId);
    expect(found?.id).toBe(created.id);
    const publicView = await repo.publicEquipment(created.publicToken);
    expect(publicView).toMatchObject({ id: created.id, name: 'Bosch Serie 4' });
  });

  it('summarises with Tashkent-local days', async () => {
    const summary = await repo.summary(WORKSPACE_A);
    expect(summary.total).toBeGreaterThan(0);
    expect(summary.daily).toHaveLength(7);
    expect(summary.daily.at(-1)!.date).toBe(
      new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10),
    );
    expect(summary.weekReceived).toBeGreaterThan(0);
    expect(summary.repairing + summary.ready + summary.returned).toBe(summary.total);
    expect(summary.thisMonth).toBe(summary.total);
  });

  it('stores accessories and finds devices by Cyrillic name or accessory', async () => {
    const created = await repo.createEquipment(adminA, {
      ...intake('ЭКГ аппарати'),
      accessories: ['EKG kabeli', '220V kabel', 'ekg KABELI'],
    });
    // Case/alphabet duplicates collapse to one entry, order preserved.
    expect(created.accessories).toEqual(['EKG kabeli', '220V kabel']);
    const fetched = await repo.getEquipment(WORKSPACE_A, created.id);
    expect(fetched?.accessories).toEqual(['EKG kabeli', '220V kabel']);
    // Latin query finds the Cyrillic device name, Cyrillic finds Latin.
    expect(
      (await repo.listEquipment(WORKSPACE_A, { search: 'ekg apparati' })).items.map((i) => i.id),
    ).toContain(created.id);
    expect(
      (await repo.listEquipment(WORKSPACE_A, { search: 'ЭКГ' })).items.map((i) => i.id),
    ).toContain(created.id);
    // Accessories are searchable too.
    expect(
      (await repo.listEquipment(WORKSPACE_A, { search: '220v kabel' })).items.map((i) => i.id),
    ).toContain(created.id);

    const updated = await repo.updateEquipment(adminA, created.id, {
      version: created.version,
      accessories: ['220V kabel'],
    });
    expect(updated.accessories).toEqual(['220V kabel']);
    // The audit trail records the accessory change.
    expect(updated.logs?.[0]?.changes).toMatchObject({
      after: { accessories: '["220V kabel"]' },
    });
  });

  it('filters export pages by status and intake date', async () => {
    const ready = await repo.createEquipment(adminA, intake('Export ready unique'));
    await repo.updateEquipment(adminA, ready.id, {
      version: ready.version,
      status: 'ready',
    });
    const repairing = await repo.createEquipment(adminA, intake('Export repairing unique'));
    const snapshot = new Date(Date.now() + 60_000).toISOString();

    const all = await repo.exportPage(WORKSPACE_A, null, snapshot);
    const readyOnly = await repo.exportPage(WORKSPACE_A, null, snapshot, { status: 'ready' });
    expect(readyOnly.items.map((item) => item.id)).toContain(ready.id);
    expect(readyOnly.items.map((item) => item.id)).not.toContain(repairing.id);
    expect(readyOnly.items.every((item) => item.status === 'ready')).toBe(true);
    expect(all.items.length).toBeGreaterThan(readyOnly.items.length);

    // A future lower bound matches nothing; the full history does.
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    expect(
      (await repo.exportPage(WORKSPACE_A, null, snapshot, { from: tomorrow })).items,
    ).toHaveLength(0);
    const history = await repo.exportPage(WORKSPACE_A, null, snapshot, {
      from: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(history.items.map((item) => item.id)).toContain(repairing.id);

    // The status filter also applies to every keyset page, not just the first.
    const firstPage = await repo.exportPage(WORKSPACE_A, null, snapshot, { status: 'ready' });
    if (firstPage.nextCursor)
      expect(
        (
          await repo.exportPage(WORKSPACE_A, firstPage.nextCursor, snapshot, {
            status: 'ready',
          })
        ).items.every((item) => item.status === 'ready'),
      ).toBe(true);
  });

  it('exports keyset pages of 250 rows without duplicates', async () => {
    // Give workspace B enough rows to require a second export page.
    await db
      .prepare(
        `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<260)
         INSERT INTO equipment(id,workspace_id,order_no,short_id,public_token,name,serial_number,owner_name,phone,issue,kind,status,breakdown_at,created_by,created_at,updated_at,search_text)
         SELECT 'b-'||n,?,n+100,'EB'||printf('%08d',n),'tok'||printf('%019d',n),'Bulk '||n,'SN'||n,'Owner','+998901110099','','other','repairing',?,'${ADMIN_B}',?,?,'bulk '||n
         FROM seq`,
      )
      .bind(
        WORKSPACE_B,
        new Date().toISOString(),
        new Date().toISOString(),
        new Date().toISOString(),
      )
      .run();
    const snapshot = new Date(Date.now() + 60_000).toISOString();
    const first = await repo.exportPage(WORKSPACE_B, null, snapshot);
    expect(first.items).toHaveLength(250);
    expect(first.nextCursor).toBeTruthy();
    const second = await repo.exportPage(WORKSPACE_B, first.nextCursor, snapshot);
    expect(second.items.length).toBeGreaterThan(0);
    const seen = new Set(first.items.map((i) => i.id));
    expect(second.items.every((i) => !seen.has(i.id))).toBe(true);
    expect(first.items[0].orderNumber >= first.items.at(-1)!.orderNumber).toBe(true);
  });

  it('survives concurrent intakes without duplicate order numbers', async () => {
    const results: Equipment[] = await Promise.all(
      Array.from({ length: 6 }, (_, i) => repo.createEquipment(adminA, intake('Concurrent ' + i))),
    );
    const numbers = results.map((r) => r.orderNumber);
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  it('stores password hashes and revokes every other session', async () => {
    await repo.createSession(
      'session-keep',
      ADMIN_A,
      new Date(Date.now() + 86_400_000).toISOString(),
    );
    await repo.createSession(
      'session-drop',
      ADMIN_A,
      new Date(Date.now() + 86_400_000).toISOString(),
    );
    await repo.updatePassword(ADMIN_A, 'pbkdf2-sha256$100000$abc$def');
    expect((await repo.userByPhone('+998901110001'))!.passwordHash).toBe(
      'pbkdf2-sha256$100000$abc$def',
    );
    await repo.deleteUserSessions(ADMIN_A, 'session-keep');
    expect(await repo.session('session-keep')).not.toBeNull();
    expect(await repo.session('session-drop')).toBeNull();
  });

  it('records the storage backend and resolves a public photo through the token', async () => {
    const photoId = 'dddddddd-1111-4111-8111-dddddddddddd';
    await repo.saveUpload({
      id: photoId,
      workspaceId: WORKSPACE_A,
      ownerId: ADMIN_A,
      kind: 'equipment',
      url: 'https://i.ibb.co/local/' + photoId + '.jpg',
      path: '/api/images/' + photoId,
      mime: 'image/jpeg',
      size: 4,
      storage: 'r2',
    });
    const stored = await repo.getUpload(WORKSPACE_A, photoId);
    expect(stored?.storage).toBe('r2');
    expect(stored?.url).toBe('/api/images/' + photoId);

    const device = await repo.createEquipment(adminA, { ...intake('Pixel 8'), photoId });
    const publicView = await repo.publicEquipment(device.publicToken);
    // The customer page gets a token-scoped address, never the upload id.
    expect(publicView?.photoUrl).toBe(`/api/public/${device.publicToken}/photo`);
    expect(JSON.stringify(publicView)).not.toContain(photoId);

    const publicUpload = await repo.publicPhotoUpload(device.publicToken);
    expect(publicUpload?.id).toBe(photoId);
    expect(publicUpload?.storage).toBe('r2');
    expect(await repo.publicPhotoUpload('z'.repeat(32))).toBeNull();
  });

  it('archives without deleting and preserves public QR status and token images', async () => {
    const photoId = await addUpload('equipment');
    const avatarId = await addUpload('avatar');
    await repo.updateProfile(adminA, {
      fullName: adminA.fullName,
      phone: adminA.phone,
      avatarId,
    });
    const device = await repo.createEquipment(adminA, {
      ...intake('Archive regression device'),
      photoId,
    });
    const before = await repo.summary(WORKSPACE_A);
    const beforeStatistics = await repo.equipmentStatistics(WORKSPACE_A, { page: 1 });
    const beforeOrganizations = await repo.organizations(WORKSPACE_A);
    const beforeOrganizationCount =
      beforeOrganizations.find((organization) => organization.id === device.organizationId)
        ?.equipmentCount ?? 0;
    const beforeTopics = await repo.topicDistricts(adminA);
    const archived = await repo.updateEquipment(adminA, device.id, {
      version: device.version,
      archived: true,
    });

    expect(archived.archivedAt).toBeTruthy();
    expect(await repo.getEquipment(WORKSPACE_A, device.id)).toBeNull();
    const archivedDetail = await repo.getEquipment(WORKSPACE_A, device.id, {
      includeArchived: true,
    });
    expect(archivedDetail).toMatchObject({
      id: device.id,
      archivedAt: archived.archivedAt,
    });
    expect(archivedDetail?.logs?.some((log) => log.action === 'created')).toBe(true);
    expect(
      (await repo.listEquipment(WORKSPACE_A, {})).items.some((item) => item.id === device.id),
    ).toBe(false);
    expect(
      (await repo.listEquipment(WORKSPACE_A, { archived: true })).items.some(
        (item) => item.id === device.id,
      ),
    ).toBe(true);
    const archivedBootstrap = await bootstrap(repo, adminA);
    expect(archivedBootstrap.equipment.items.some((item) => item.id === device.id)).toBe(false);
    expect(archivedBootstrap.activity.some((log) => log.equipmentId === device.id)).toBe(false);
    expect(await repo.findByCode(WORKSPACE_A, device.shortId)).toMatchObject({
      id: device.id,
      archivedAt: archived.archivedAt,
    });
    expect((await repo.summary(WORKSPACE_A)).total).toBe(before.total - 1);
    const afterStatistics = await repo.equipmentStatistics(WORKSPACE_A, { page: 1 });
    expect(afterStatistics.groups.reduce((sum, group) => sum + Number(group.count), 0)).toBe(
      beforeStatistics.groups.reduce((sum, group) => sum + Number(group.count), 0) - 1,
    );
    const afterOrganizations = await repo.organizations(WORKSPACE_A);
    expect(
      afterOrganizations.find((organization) => organization.id === device.organizationId)
        ?.equipmentCount ?? 0,
    ).toBe(beforeOrganizationCount - 1);
    const afterTopics = await repo.topicDistricts(adminA);
    expect(afterTopics.reduce((sum, area) => sum + area.equipmentCount, 0)).toBe(
      beforeTopics.reduce((sum, area) => sum + area.equipmentCount, 0) - 1,
    );
    expect(
      (await repo.topicMessages(adminA, { search: 'Archive regression device', limit: 20 })).items,
    ).not.toContainEqual(expect.objectContaining({ id: device.id }));
    expect((await repo.activity(WORKSPACE_A)).some((log) => log.equipmentId === device.id)).toBe(
      false,
    );
    expect(
      (await repo.exportPage(WORKSPACE_A, null, new Date().toISOString())).items.some(
        (item) => item.id === device.id,
      ),
    ).toBe(false);
    await expect(
      repo.updateEquipment(adminA, device.id, { version: archived.version, status: 'ready' }),
    ).rejects.toMatchObject({ code: 'EQUIPMENT_ARCHIVED' });

    const publicView = await repo.publicEquipment(device.publicToken);
    expect(publicView).toMatchObject({
      status: device.status,
      name: device.name,
      archivedAt: archived.archivedAt,
    });
    expect(publicView?.photoUrl).toBe(`/api/public/${device.publicToken}/photo`);
    expect((await repo.publicPhotoUpload(device.publicToken))?.id).toBe(photoId);
    expect((await repo.publicAvatarUpload(device.publicToken))?.id).toBe(avatarId);

    const restored = await repo.updateEquipment(adminA, device.id, {
      version: archived.version,
      archived: false,
    });
    expect(restored.archivedAt).toBeNull();
    expect(await repo.getEquipment(WORKSPACE_A, device.id)).toMatchObject({ id: device.id });
    expect((await repo.summary(WORKSPACE_A)).total).toBe(before.total);
    const restoredStatistics = await repo.equipmentStatistics(WORKSPACE_A, { page: 1 });
    expect(restoredStatistics.groups.reduce((sum, group) => sum + Number(group.count), 0)).toBe(
      beforeStatistics.groups.reduce((sum, group) => sum + Number(group.count), 0),
    );
    const restoredOrganizations = await repo.organizations(WORKSPACE_A);
    expect(
      restoredOrganizations.find((organization) => organization.id === device.organizationId)
        ?.equipmentCount ?? 0,
    ).toBe(beforeOrganizationCount);
    const restoredTopics = await repo.topicDistricts(adminA);
    expect(restoredTopics.reduce((sum, area) => sum + area.equipmentCount, 0)).toBe(
      beforeTopics.reduce((sum, area) => sum + area.equipmentCount, 0),
    );
    expect(
      (await repo.topicMessages(adminA, { search: 'Archive regression device', limit: 20 })).items,
    ).toContainEqual(expect.objectContaining({ id: device.id }));
    expect((await repo.activity(WORKSPACE_A)).some((log) => log.equipmentId === device.id)).toBe(
      true,
    );
    expect(
      (await repo.exportPage(WORKSPACE_A, null, new Date().toISOString())).items.some(
        (item) => item.id === device.id,
      ),
    ).toBe(true);
    expect((await repo.publicEquipment(device.publicToken))?.archivedAt).toBeNull();
  });

  it('serves locally stored image bytes and returns the proxy path', async () => {
    const id = 'cccccccc-1111-4111-8111-cccccccccccc';
    await repo.saveUpload({
      id,
      workspaceId: WORKSPACE_A,
      ownerId: ADMIN_A,
      kind: 'avatar',
      // 0002 keeps the legacy CHECK on `url`; `path` is the readable address.
      url: 'https://i.ibb.co/local/' + id + '.jpg',
      path: '/api/images/' + id,
      mime: 'image/jpeg',
      size: 4,
      data: Buffer.from([1, 2, 3, 4]).toString('base64'),
    });
    const upload = await repo.getUpload(WORKSPACE_A, id);
    expect(upload?.url).toBe('/api/images/' + id);
    expect(upload?.path).toBe('/api/images/' + id);
    expect(Buffer.from(upload!.data!, 'base64')).toEqual(Buffer.from([1, 2, 3, 4]));
    expect(await repo.getUpload(WORKSPACE_B, id)).toBeNull();
    await repo.updateProfile(adminA, {
      fullName: adminA.fullName,
      phone: adminA.phone,
      avatarId: id,
    });
    expect((await repo.getUser(ADMIN_A))!.avatarUrl).toBe('/api/images/' + id);
  });

  it('reuses an existing organization instead of duplicating it', async () => {
    await repo.createEquipment(adminA, intake('Org test 1'));
    await repo.createEquipment(adminA, intake('Org test 2'));
    const rows = await db
      .prepare('SELECT COUNT(*) AS c FROM organizations WHERE workspace_id=? AND normalized_name=?')
      .bind(WORKSPACE_A, 'texnomart')
      .first<{ c: number }>();
    expect(rows!.c).toBe(1);
  });

  it('saves and reuses manual organizations per workspace and district, even beyond the cards limit', async () => {
    const organizationName = 'To‘raqo‘rg‘on sinov markazi';
    const districtId = 'toraqorgon-tumani';
    const otherDistrict = 'chortoq-tumani';
    const input = {
      ...intake('Scoped intake'),
      organizationName,
      organizationDistrictId: districtId,
    };
    const prepare = vi.spyOn(db, 'prepare');
    try {
      const first = await repo.createEquipment(workerA, input);
      const duplicate = await repo.createEquipment(workerA, {
        ...input,
        organizationName: 'Тўрақўрғон синов маркази',
      });
      const other = await repo.createEquipment(workerA, {
        ...input,
        organizationDistrictId: otherDistrict,
      });
      const otherWorkspace = await repo.createEquipment(adminB, input);
      expect(first).toMatchObject({ organizationName, organizationDistrictId: districtId });
      expect(duplicate).toMatchObject({ organizationId: first.organizationId, organizationName });
      expect(
        new Set([first.organizationId, other.organizationId, otherWorkspace.organizationId]).size,
      ).toBe(3);

      const statusOnly = await repo.updateEquipment(workerA, first.id, {
        version: first.version,
        status: 'ready',
      });
      expect(statusOnly).toMatchObject({
        organizationId: first.organizationId,
        organizationDistrictId: districtId,
      });
      const nameOnly = await repo.updateEquipment(workerA, first.id, {
        version: statusOnly.version,
        organizationName: 'New center',
      });
      expect(nameOnly).toMatchObject({
        organizationName: 'New center',
        organizationDistrictId: districtId,
      });
      const moved = await repo.updateEquipment(workerA, first.id, {
        version: nameOnly.version,
        organizationName,
        organizationDistrictId: otherDistrict,
      });
      expect(moved).toMatchObject({
        organizationId: other.organizationId,
        organizationDistrictId: otherDistrict,
      });
      expect(
        (
          await repo.listEquipment(WORKSPACE_A, { organizationId: first.organizationId! })
        ).items.map(({ id }) => id),
      ).toEqual([duplicate.id]);
      expect(
        (await repo.listEquipment(WORKSPACE_B, { organizationId: first.organizationId! })).total,
      ).toBe(0);

      await repo.updateOrganization(WORKSPACE_A, first.organizationId!, {
        name: 'QA manual institution',
      });
      expect(await repo.getEquipment(WORKSPACE_A, duplicate.id)).toMatchObject({
        organizationName: 'QA manual institution',
        organizationDistrictId: districtId,
      });
      await expect(
        repo.updateOrganization(WORKSPACE_B, first.organizationId!, { name: 'Wrong tenant' }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        repo.createEquipment(workerA, { ...input, organizationDistrictId: 'unknown-tumani' }),
      ).rejects.toMatchObject({ status: 400, code: 'INVALID_DISTRICT' });
      await expect(
        repo.createEquipment(workerA, { ...input, organizationName: '  ' }),
      ).rejects.toMatchObject({ status: 400, code: 'INSTITUTION_NAME_REQUIRED' });
      expect(
        prepare.mock.calls.some(([sql]) => /FROM service_(districts|institutions)/.test(sql)),
      ).toBe(false);

      await repo.deleteEquipment(workerA, duplicate.id);
      expect(await repo.organizations(WORKSPACE_A, 'QA manual institution')).toEqual([]);
      const insert = shim.raw.prepare(
        'INSERT INTO organizations(id,workspace_id,name,normalized_name,created_at,updated_at,district_id) VALUES(?,?,?,?,?,?,?)',
      );
      const now = new Date().toISOString();
      for (let i = 0; i <= 100; i++) {
        const name = `Auxiliary institution ${i}`;
        insert.run(
          crypto.randomUUID(),
          WORKSPACE_A,
          name,
          organizationLookupKey(name, districtId),
          now,
          now,
          districtId,
        );
      }
      const reload = await initializeApp(repo, workerA);
      expect(reload.organizationDirectory.saved.length).toBeGreaterThan(100);
      expect(reload.organizationDirectory.saved).toContainEqual({
        id: first.organizationId,
        name: 'QA manual institution',
        districtId,
      });
      expect(
        reload.organizationDirectory.saved.some(({ id }) => id === otherWorkspace.organizationId),
      ).toBe(false);
      const reused = await repo.createEquipment(workerA, {
        ...input,
        organizationName: 'QA Manual Institution',
      });
      expect(reused.organizationId).toBe(first.organizationId);
    } finally {
      prepare.mockRestore();
    }
  });

  it('stores ordered intake and handover galleries while retaining primary-photo compatibility', async () => {
    const first = await addUpload('equipment');
    const second = await addUpload('equipment');
    const receiptOne = await addUpload('receipt');
    const receiptTwo = await addUpload('receipt');
    const created = await repo.createEquipment(adminA, {
      ...intake('Multi photo device'),
      photoId: first,
      photoIds: [first, second],
    });
    expect(created.photoId).toBe(first);
    expect(created.photos.map((image) => image.id)).toEqual([first, second]);
    expect(created.photos[0].url).toBe(`/api/images/${first}`);

    const updated = await repo.updateEquipment(adminA, created.id, {
      version: created.version,
      status: 'returned',
      photoIds: [second, first],
      receiptId: receiptOne,
      receiptIds: [receiptOne, receiptTwo],
    });
    expect(updated.photoId).toBe(second);
    expect(updated.photos.map((image) => image.id)).toEqual([second, first]);
    expect(updated.receiptId).toBe(receiptOne);
    expect(updated.receipts.map((image) => image.id)).toEqual([receiptOne, receiptTwo]);
    expect(updated.logs?.[0].changes.after).toMatchObject({ status: 'returned' });
  });

  it('limits recent activity to 24 hours and includes the current actor avatar', async () => {
    const avatar = await addUpload('avatar');
    await repo.updateProfile(adminA, {
      fullName: adminA.fullName,
      phone: adminA.phone,
      avatarId: avatar,
    });
    const device = await repo.createEquipment(adminA, intake('Avatar activity device'));
    const oldId = crypto.randomUUID();
    const oldDate = new Date(Date.now() - ACTIVITY_WINDOW_MS - 3600_000).toISOString();
    await db
      .prepare(
        `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
         VALUES(?,?,?,?,?,'updated',NULL,'repairing','{}',?)`,
      )
      .bind(oldId, WORKSPACE_A, device.id, ADMIN_A, adminA.fullName, oldDate)
      .run();
    const activity = await repo.activity(WORKSPACE_A);
    const recent = activity.find((log) => log.equipmentId === device.id);
    expect(recent?.actorAvatarUrl).toBe(`/api/images/${avatar}`);
    expect(activity.some((log) => log.id === oldId)).toBe(false);
    expect(
      activity.every((log) => new Date(log.createdAt).getTime() >= Date.now() - ACTIVITY_WINDOW_MS),
    ).toBe(true);
    // Logs older than 24 hours are permanently purged from the database.
    expect(
      (await repo.getEquipment(WORKSPACE_A, device.id))?.logs?.some((log) => log.id === oldId),
    ).toBe(false);
    const expiredRow = await db
      .prepare('SELECT COUNT(*) AS count FROM repair_logs WHERE id=?')
      .bind(oldId)
      .first<{ count: number }>();
    expect(Number(expiredRow?.count)).toBe(0);
  });

  it('filters intake dates using half-open Tashkent calendar ranges', async () => {
    const today = await repo.createEquipment(adminA, intake('Date filter today unique'));
    const yesterday = await repo.createEquipment(adminA, intake('Date filter yesterday unique'));
    const month = await repo.createEquipment(adminA, intake('Date filter month unique'));
    const yesterdayRange = creationDateRange('yesterday')!;
    const monthRange = creationDateRange('thisMonth')!;
    await db
      .prepare('UPDATE equipment SET created_at=? WHERE id=?')
      .bind(yesterdayRange.from, yesterday.id)
      .run();
    await db
      .prepare('UPDATE equipment SET created_at=? WHERE id=?')
      .bind(monthRange.from, month.id)
      .run();

    const todayPage = await repo.listEquipment(WORKSPACE_A, {
      search: 'Date filter today unique',
      created: 'today',
    });
    expect(todayPage.items.map((item) => item.id)).toEqual([today.id]);
    const yesterdayPage = await repo.listEquipment(WORKSPACE_A, {
      search: 'Date filter yesterday unique',
      created: 'yesterday',
    });
    expect(yesterdayPage.items.map((item) => item.id)).toEqual([yesterday.id]);
    const monthPage = await repo.listEquipment(WORKSPACE_A, {
      search: 'Date filter month unique',
      created: 'thisMonth',
    });
    expect(monthPage.items.map((item) => item.id)).toEqual([month.id]);
    expect(
      (
        await repo.listEquipment(WORKSPACE_A, {
          search: 'Date filter yesterday unique',
          created: 'today',
        })
      ).total,
    ).toBe(0);
  });

  it('permanently deletes equipment, its gallery, repair logs and unreferenced uploads', async () => {
    const before = await repo.summary(WORKSPACE_A);
    const beforeWorkspace = await repo.getWorkspace(WORKSPACE_A);
    const photoId = await addUpload('equipment');
    const device = await repo.createEquipment(adminA, {
      ...intake('Hard delete device'),
      photoIds: [photoId],
    });
    await repo.deleteEquipment(adminA, device.id);
    expect(await repo.getEquipment(WORKSPACE_A, device.id)).toBeNull();
    expect(await repo.publicEquipment(device.publicToken)).toBeNull();
    expect((await repo.listEquipment(WORKSPACE_A, { search: 'Hard delete device' })).total).toBe(0);
    expect((await repo.summary(WORKSPACE_A)).total).toBe(before.total);
    expect((await repo.activity(WORKSPACE_A)).some((log) => log.equipmentId === device.id)).toBe(
      false,
    );
    const equipmentRow = await db
      .prepare('SELECT COUNT(*) AS count FROM equipment WHERE id=?')
      .bind(device.id)
      .first<{ count: number }>();
    expect(Number(equipmentRow?.count)).toBe(0);
    const galleryCount = await db
      .prepare('SELECT COUNT(*) AS count FROM equipment_images WHERE equipment_id=?')
      .bind(device.id)
      .first<{ count: number }>();
    expect(Number(galleryCount?.count)).toBe(0);
    const history = await db
      .prepare('SELECT COUNT(*) AS count FROM repair_logs WHERE equipment_id=?')
      .bind(device.id)
      .first<{ count: number }>();
    expect(Number(history?.count)).toBe(0);
    expect(await repo.getUpload(WORKSPACE_A, photoId)).toBeNull();
    const afterWorkspace = await repo.getWorkspace(WORKSPACE_A);
    expect(afterWorkspace.dataVersion).toBeGreaterThan(beforeWorkspace.dataVersion);
  });

  it('permanently deletes a worker, revokes sessions and preserves equipment createdByName', async () => {
    const worker = await repo.createWorker(WORKSPACE_A, {
      fullName: 'Deleted Worker',
      phone: '+998901119999',
      role: 'worker',
      passwordHash: 'x',
    });
    const device = await repo.createEquipment(worker, intake('Deleted worker history'));
    await repo.createSession(
      'deleted-worker-session',
      worker.id,
      new Date(Date.now() + 3600_000).toISOString(),
    );
    await repo.deleteWorker(adminA, worker.id);
    expect(await repo.getUser(worker.id)).toBeNull();
    expect(await repo.userByPhone(worker.phone)).toBeNull();
    expect(await repo.session('deleted-worker-session')).toBeNull();
    expect((await repo.workers(WORKSPACE_A)).some((user) => user.id === worker.id)).toBe(false);
    const userRow = await db
      .prepare('SELECT COUNT(*) AS count FROM users WHERE id=?')
      .bind(worker.id)
      .first<{ count: number }>();
    expect(Number(userRow?.count)).toBe(0);
    const preserved = await repo.getEquipment(WORKSPACE_A, device.id);
    expect(preserved?.createdByName).toBe('Deleted Worker');
    expect(preserved?.logs?.[0]?.actorName).toBe('Deleted Worker');
    expect(preserved?.logs?.[0]?.actorAvatarUrl).toBeNull();
    await expect(repo.deleteWorker(adminA, ADMIN_A)).rejects.toMatchObject({ status: 400 });
  });

  it('stores the spare parts typed by the workshop', async () => {
    expect(await repo.spareParts(WORKSPACE_A)).toEqual([]);
    const list = await repo.rememberSpareParts(WORKSPACE_A, [
      'EKG kabeli',
      // Same part in Cyrillic: one row, not two.
      'ЭКГ кабели',
      '220V kabel',
    ]);
    expect(list.map((part) => part.name).sort()).toEqual(['220V kabel', 'EKG kabeli']);
    // The two spellings are one batch entry, so this first insert counts once.
    expect(list.find((part) => part.name === 'EKG kabeli')?.usageCount).toBe(1);

    // The list travels with the first bootstrap payload, exactly like
    // organizations, so the intake never asks for it per keystroke.
    const payload = await bootstrap(repo, adminA);
    expect(payload.spareParts.map((part) => part.name)).toEqual(
      expect.arrayContaining(['220V kabel', 'EKG kabeli']),
    );

    // A part used again is only touched, never duplicated, and a Cyrillic
    // retype keeps the spelling that was stored first.
    await repo.rememberSpareParts(WORKSPACE_A, ['ЭКГ кабели']);
    const again = await repo.spareParts(WORKSPACE_A);
    expect(again.filter((part) => part.name === 'EKG kabeli')).toHaveLength(1);
    expect(again.find((part) => part.name === 'EKG kabeli')?.usageCount).toBe(2);

    // The list is workspace-scoped.
    expect(await repo.spareParts(WORKSPACE_B)).toEqual([]);

    // Deleting a suggestion never touches a saved order: the device keeps its
    // own copy of the accessory names.
    const created = await repo.createEquipment(adminA, {
      ...intake('EKG apparati 500'),
      accessories: ['EKG kabeli'],
    });
    expect(created.accessories).toEqual(['EKG kabeli']);

    const part = (await repo.spareParts(WORKSPACE_A)).find((item) => item.name === '220V kabel')!;
    await repo.deleteSparePart(WORKSPACE_A, part.id);
    expect((await repo.spareParts(WORKSPACE_A)).some((item) => item.id === part.id)).toBe(false);
    await expect(repo.deleteSparePart(WORKSPACE_A, part.id)).rejects.toMatchObject({ status: 404 });
    expect((await repo.getEquipment(WORKSPACE_A, created.id))?.accessories).toEqual(['EKG kabeli']);
  });

  it('keeps Gemini intake off by default and persists the workspace opt-in', async () => {
    expect((await repo.getWorkspace(WORKSPACE_A)).voiceAssistantEnabled).toBe(false);
    expect((await repo.getWorkspace(WORKSPACE_B)).voiceAssistantEnabled).toBe(false);

    const enabled = await repo.updateWorkspace(WORKSPACE_A, {
      name: 'Alpha servis',
      city: 'Toshkent',
      requireHandoverPhoto: false,
      voiceAssistantEnabled: true,
    });
    expect(enabled.voiceAssistantEnabled).toBe(true);
    expect((await repo.getWorkspace(WORKSPACE_A)).voiceAssistantEnabled).toBe(true);

    const disabled = await repo.updateWorkspace(WORKSPACE_A, {
      name: 'Alpha servis',
      city: 'Toshkent',
      requireHandoverPhoto: false,
      voiceAssistantEnabled: false,
    });
    expect(disabled.voiceAssistantEnabled).toBe(false);
  });

  it('stores and clears the service center logo on the workspace', async () => {
    const logoId = await addUpload('avatar');
    const updated = await repo.updateWorkspace(WORKSPACE_A, {
      name: 'Alpha Pro Servis',
      city: 'Toshkent',
      requireHandoverPhoto: false,
      logoId,
    });
    expect(updated.name).toBe('Alpha Pro Servis');
    expect(updated.logoId).toBe(logoId);
    expect(updated.logoUrl).toBe(`/api/images/${logoId}`);

    const cleared = await repo.updateWorkspace(WORKSPACE_A, {
      name: 'Alpha servis',
      city: 'Toshkent',
      requireHandoverPhoto: false,
      logoId: null,
    });
    expect(cleared.logoId).toBeNull();
    expect(cleared.logoUrl).toBeNull();
  });
});

async function metricsFixture(schema = readSchema()) {
  const shim = createD1Shim();
  onTestFinished(() => shim.dispose());
  shim.apply(schema);
  await seed(shim.database);
  const repo = createD1Repository(shim.database);
  const adminA = (await repo.getUser(ADMIN_A))!;
  const adminB = (await repo.getUser(ADMIN_B))!;
  return { repo, db: shim.database, adminA, adminB };
}

function freezeMetricsTime(date: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(date));
  onTestFinished(() => {
    vi.useRealTimers();
  });
}

describe('D1 administrator metrics', () => {
  it('groups intake by linked district, current status and exact name within the Tashkent period', async () => {
    freezeMetricsTime('2026-10-31T18:59:59.999Z');
    const { repo, adminA, adminB } = await metricsFixture();
    const chortoq = { ...intake('Portativ EKG'), organizationDistrictId: 'chortoq-tumani' };
    await repo.createEquipment(adminA, { ...chortoq, name: 'Old month' });
    vi.setSystemTime(new Date('2026-10-31T19:00:00.000Z')); // Nov 1, 00:00 in Tashkent
    const fixed = await repo.createEquipment(adminA, chortoq);
    await repo.updateEquipment(adminA, fixed.id, { version: fixed.version, status: 'ready' });
    await repo.createEquipment(adminA, chortoq);
    await repo.createEquipment(adminA, { ...chortoq, organizationDistrictId: 'chust-tumani' });
    await repo.createEquipment(adminA, { ...intake('Ultratovush'), organizationName: '' });
    await repo.createEquipment(adminA, intake('Monitor')); // a saved, districtless organization
    const deleted = await repo.createEquipment(adminA, intake('Removed'));
    await repo.deleteEquipment(adminA, deleted.id);
    await repo.createEquipment(adminB, { ...chortoq, name: 'Other workspace' });
    const range = exportDateRange('month')!;
    vi.setSystemTime(new Date(range.to));
    await repo.createEquipment(adminA, { ...chortoq, name: 'Next month' });

    const stats = await repo.equipmentStatistics(WORKSPACE_A, { range, page: 1 });
    expect(stats.groups.reduce((count, group) => count + group.count, 0)).toBe(5);
    expect(stats.groups).toEqual(
      expect.arrayContaining([
        { districtId: 'chortoq-tumani', status: 'ready', kind: 'other', count: 1 },
        { districtId: 'chortoq-tumani', status: 'repairing', kind: 'other', count: 1 },
        { districtId: 'chust-tumani', status: 'repairing', kind: 'other', count: 1 },
      ]),
    );
    expect(stats.names.items).toEqual([
      { name: 'Portativ EKG', count: 3 },
      { name: 'Monitor', count: 1 },
      { name: 'Ultratovush', count: 1 },
    ]);
    const chortoqOnly = await repo.equipmentStatistics(WORKSPACE_A, {
      districtId: 'chortoq-tumani',
      range,
      page: 1,
    });
    expect(chortoqOnly.groups).toEqual(stats.groups);
    expect(chortoqOnly.names.items).toEqual([{ name: 'Portativ EKG', count: 2 }]);
    const unassigned = await repo.equipmentStatistics(WORKSPACE_A, {
      districtId: null,
      range,
      page: 1,
    });
    expect(unassigned.names.items).toEqual([
      { name: 'Monitor', count: 1 },
      { name: 'Ultratovush', count: 1 },
    ]);
    expect((await repo.equipmentStatistics(WORKSPACE_B, { range, page: 1 })).names.items).toEqual([
      { name: 'Other workspace', count: 1 },
    ]);
  });

  it('paginates recorded device names deterministically and returns the total even on an empty page', async () => {
    const { repo, adminA } = await metricsFixture();
    const size = STATISTICS_NAME_PAGE_SIZE;
    for (let i = 0; i <= size; ++i)
      await repo.createEquipment(adminA, intake(`Apparat ${String(i).padStart(2, '0')}`));
    const first = await repo.equipmentStatistics(WORKSPACE_A, { page: 1 });
    const second = await repo.equipmentStatistics(WORKSPACE_A, { page: 2 });
    const beyond = await repo.equipmentStatistics(WORKSPACE_A, { page: 3 });
    expect(first.names).toMatchObject({ total: size + 1, page: 1, pageSize: size });
    expect(first.names.items).toHaveLength(size);
    expect(first.names.items[0]).toEqual({ name: 'Apparat 00', count: 1 });
    expect(second.names.items).toEqual([{ name: `Apparat ${size}`, count: 1 }]);
    expect(beyond.names).toMatchObject({ total: size + 1, items: [] });
  });

  it('counts legacy intake as unassigned when the district migration has not been applied', async () => {
    const { repo, adminA } = await metricsFixture(readSchemaUpTo('0013_namangan_institutions.sql'));
    await repo.createEquipment(adminA, intake('Monitor'));
    const stats = await repo.equipmentStatistics(WORKSPACE_A, { districtId: null, page: 1 });
    expect(stats.groups).toEqual([
      { districtId: null, status: 'repairing', kind: 'monitor', count: 1 },
    ]);
    expect(stats.names.items).toEqual([{ name: 'Monitor', count: 1 }]);
    expect(
      (await repo.equipmentStatistics(WORKSPACE_A, { districtId: 'chust-tumani', page: 1 })).names
        .items,
    ).toEqual([]);
  });
});

describe('D1 staff topics', () => {
  it('keeps visible topic counts tenant- and reader-scoped, including unassigned devices', async () => {
    const { repo, db, adminA, adminB } = await metricsFixture();
    const scope = {
      organizationName: 'Markaziy poliklinika',
      organizationDistrictId: 'chust-tumani',
    };
    const item = await repo.createEquipment(adminA, { ...intake('EKG apparati'), ...scope });
    const other = await repo.createEquipment(adminB, { ...intake('Private apparatus'), ...scope });
    const legacy = await repo.createEquipment(adminA, {
      ...intake('UTT apparati'),
      organizationName: '',
    });
    const worker = (await repo.getUser(WORKER_A))!;
    const district = () =>
      repo.topicDistricts(adminA).then((list) => list.find(({ id }) => id === 'chust-tumani'));
    expect(await district()).toMatchObject({
      equipmentCount: 1,
      organizationCount: 1,
      activeCount: 1,
      unreadCount: 1,
    });
    expect((await repo.topicDistricts(adminA)).at(-1)).toMatchObject({
      id: null,
      equipmentCount: 1,
    });
    expect(await repo.topicOrganizations(adminA, 'chust-tumani', 1, 'поликлиника')).toMatchObject({
      items: [{ id: item.organizationId, unreadCount: 1 }],
      nextPage: null,
    });
    const thread = { districtId: 'chust-tumani', organizationId: item.organizationId };
    expect((await repo.topicMessages(adminB, { scope: thread, limit: 16 })).items).toEqual([]);
    expect(
      (
        await repo.topicMessages(adminA, {
          scope: { ...thread, districtId: 'norin-tumani' },
          limit: 16,
        })
      ).items,
    ).toEqual([]);
    expect(
      (
        await repo.topicMessages(adminA, {
          scope: { districtId: null, organizationId: null },
          limit: 16,
        })
      ).items[0]?.id,
    ).toBe(legacy.id);
    await repo.markTopicRead(adminA, other.id, other.version);
    await repo.markTopicRead(adminA, item.id, item.version);
    expect(await district()).toMatchObject({ unreadCount: 0 });
    expect((await repo.topicMessages(worker, { scope: thread, limit: 16 })).items[0]?.unread).toBe(
      true,
    );
    const updated = await repo.updateEquipment(worker, item.id, {
      version: item.version,
      status: 'ready',
      repairNote: 'EKG kabeli almashtirildi',
    });
    expect(await district()).toMatchObject({ activeCount: 0, unreadCount: 1 });
    await repo.markTopicRead(adminA, item.id, updated.version);
    await repo.markTopicRead(adminA, item.id, item.version); // stale tab cannot roll back a receipt
    expect(
      (await repo.topicMessages(adminA, { scope: thread, limit: 16, search: 'ЭКГ' })).items,
    ).toEqual([
      expect.objectContaining({
        id: item.id,
        unread: false,
        status: 'ready',
        repairNote: 'EKG kabeli almashtirildi',
      }),
    ]);
    await repo.deleteEquipment(adminA, item.id);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM topic_reads').first()).toEqual({ n: 0 });
  });

  it('stores contract dates and notes only for the feed and filters the paginated district results', async () => {
    const { repo, db, adminA, adminB } = await metricsFixture();
    const scope = { districtId: 'chust-tumani' };
    const create = (name: string, organizationName: string) =>
      repo.createEquipment(adminA, {
        ...intake(name),
        organizationName,
        organizationDistrictId: scope.districtId,
      });
    const older = await create('EKG one', 'Clinic A');
    const newer = await create('EKG two', 'Clinic B');
    const pending = await create('EKG three', 'Clinic C');
    const get = (id: string) => repo.getTopicContract(adminA.workspaceId, id);
    expect(await get(older.id)).toBeNull();
    const first = await repo.saveTopicContract(adminA.workspaceId, older.id, {
      issued: true,
      note: 'first note',
    });
    expect(first?.issuedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await repo.saveTopicContract(adminA.workspaceId, newer.id, { issued: true });
    const edited = await repo.saveTopicContract(adminA.workspaceId, older.id, {
      issued: true,
      note: 'edited note',
    });
    expect(edited).toEqual({ issuedAt: first?.issuedAt, note: 'edited note' });
    expect(await get(older.id)).toEqual(edited);
    expect(await repo.getEquipment(adminA.workspaceId, older.id)).not.toHaveProperty('contract');
    expect(await repo.getEquipment(adminA.workspaceId, older.id)).toMatchObject({
      version: older.version,
    });
    expect(await repo.getTopicContract(adminB.workspaceId, older.id)).toBeNull();
    await expect(
      repo.saveTopicContract(adminB.workspaceId, older.id, { issued: false }),
    ).rejects.toMatchObject({ status: 404 });
    const query = {
      scope,
      limit: 1,
      contract: 'issued',
      status: 'repairing',
      search: 'ЭКГ',
    } as const;
    const head = await repo.topicMessages(adminA, query);
    expect(head).toMatchObject({ items: [{ id: newer.id }], before: newer.orderNumber });
    expect(await repo.topicMessages(adminA, { ...query, before: head.before! })).toMatchObject({
      items: [{ id: older.id, contract: edited }],
      before: null,
    });
    expect((await repo.topicMessages(adminA, { ...query, status: 'ready' })).items).toEqual([]);
    expect(
      (await repo.topicMessages(adminA, { ...query, contract: 'pending' })).items[0],
    ).toMatchObject({ id: pending.id, contract: null });
    expect(
      await repo.saveTopicContract(adminA.workspaceId, older.id, {
        issued: false,
        note: 'discarded',
      }),
    ).toBeNull();
    expect(await get(older.id)).toBeNull();
    await repo.deleteEquipment(adminA, newer.id);
    expect(
      await db.prepare('SELECT 1 FROM topic_contracts WHERE equipment_id=?').bind(newer.id).first(),
    ).toBeNull();
  });

  it('marks an entire organization beyond one page without affecting other scopes, readers or newer versions', async () => {
    const { repo, db, adminA, adminB } = await metricsFixture();
    const scope = { organizationDistrictId: 'chust-tumani' };
    const sibling = await repo.createEquipment(adminA, {
      ...intake('Sibling'),
      ...scope,
      organizationName: 'Other clinic',
    });
    const foreign = await repo.createEquipment(adminB, { ...intake('Foreign'), ...scope });
    const unassigned = await repo.createEquipment(adminA, {
      ...intake('Unassigned'),
      organizationName: '',
    });
    const records: Equipment[] = [];
    for (let index = 0; index < 19; index++) {
      records.push(await repo.createEquipment(adminA, { ...intake('EKG apparati'), ...scope }));
    }
    const [older, future, removed] = records;
    await repo.deleteEquipment(adminA, removed.id);
    const cutoff = '2030-01-01T00:00:00.000Z';
    await db
      .prepare('UPDATE equipment SET updated_at=? WHERE id=?')
      .bind('2030-01-01T00:00:01.000Z', future.id)
      .run();
    const thread = { districtId: 'chust-tumani', organizationId: older.organizationId };
    const head = await repo.topicMessages(adminA, { scope: thread, limit: 16 });
    expect(head.before).not.toBeNull();
    expect(head.items.some(({ id }) => id === older.id)).toBe(false);
    expect(
      await repo.markTopicScopeRead(adminA, { ...thread, districtId: 'norin-tumani' }, cutoff),
    ).toBe(0);
    expect(await repo.markTopicScopeRead(adminB, thread, cutoff)).toBe(0);
    expect(await repo.markTopicScopeRead(adminA, thread, cutoff)).toBe(17);
    expect(await repo.markTopicScopeRead(adminA, thread, cutoff)).toBe(0);
    const all = (await repo.topicMessages(adminA, { limit: 100 })).items;
    expect(
      all
        .filter(({ unread }) => unread)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([sibling.id, unassigned.id, future.id].sort());
    const worker = (await repo.getUser(WORKER_A))!;
    expect(
      (await repo.topicMessages(worker, { scope: thread, limit: 50 })).items.every(
        ({ unread }) => unread,
      ),
    ).toBe(true);
    expect((await repo.topicMessages(adminB, { limit: 10 })).items).toMatchObject([
      { id: foreign.id, unread: true },
    ]);
    await repo.updateEquipment(worker, older.id, {
      version: older.version,
      repairNote: 'Keyingi yangilanish',
    });
    expect(await repo.topicOrganizations(adminA, thread.districtId, 1, '')).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ id: older.organizationId, unreadCount: 2 }),
      ]),
    });
    expect(
      await repo.markTopicScopeRead(adminA, { districtId: null, organizationId: null }, cutoff),
    ).toBe(1);
  });

  it('paginates topic messages by order cursor without overlap when new orders arrive', async () => {
    const { repo, adminA } = await metricsFixture();
    const seed = { ...intake('Monitor'), organizationDistrictId: 'chortoq-tumani' };
    for (let i = 0; i < 5; i++) await repo.createEquipment(adminA, seed);
    const head = await repo.topicMessages(adminA, { limit: 2 });
    expect(head.items.map(({ orderNumber }) => orderNumber)).toEqual(['000005', '000004']);
    expect(head.before).toBe('000004');
    await repo.createEquipment(adminA, seed);
    const next = await repo.topicMessages(adminA, { limit: 2, before: head.before! });
    expect(next.items.map(({ orderNumber }) => orderNumber)).toEqual(['000003', '000002']);
    const tail = await repo.topicMessages(adminA, { limit: 2, before: next.before! });
    expect(tail.items.map(({ orderNumber }) => orderNumber)).toEqual(['000001']);
    expect(tail.before).toBeNull();
  });
});

describe('D1 organization district edits', () => {
  it('moves existing equipment links and stats while keeping district-aware intake reuse', async () => {
    const { repo, adminA, adminB } = await metricsFixture();
    const name = 'Markaziy sinov klinikasi';
    const input = { ...intake('UTT apparati'), organizationName: name };
    const first = await repo.createEquipment(adminA, input);
    const second = await repo.createEquipment(adminA, { ...input, name: 'EKG apparati' });
    const foreign = await repo.createEquipment(adminB, {
      ...input,
      organizationDistrictId: 'norin-tumani',
    });
    const id = first.organizationId!;
    expect(second.organizationId).toBe(id);
    expect(foreign.organizationId).not.toBe(id);
    await expect(
      repo.updateOrganization(WORKSPACE_B, id, { name, districtId: 'norin-tumani' }),
    ).rejects.toMatchObject({ status: 404 });

    const beforeMove = await repo.getWorkspace(WORKSPACE_A);
    const beforeForeign = await repo.getWorkspace(WORKSPACE_B);
    expect(
      await repo.updateOrganization(WORKSPACE_A, id, { name, districtId: 'norin-tumani' }),
    ).toEqual({ id, name, districtId: 'norin-tumani' });
    expect((await repo.getWorkspace(WORKSPACE_A)).dataVersion).toBe(beforeMove.dataVersion + 1);
    expect((await repo.getWorkspace(WORKSPACE_B)).dataVersion).toBe(beforeForeign.dataVersion);
    for (const key of [first.id, second.id])
      expect(await repo.getEquipment(WORKSPACE_A, key)).toMatchObject({
        organizationId: id,
        organizationName: name,
        organizationDistrictId: 'norin-tumani',
      });
    expect((await repo.organizationDirectory(WORKSPACE_A)).saved).toEqual([
      { id, name, districtId: 'norin-tumani' },
    ]);
    expect(
      (await repo.equipmentStatistics(WORKSPACE_A, { districtId: 'norin-tumani', page: 1 })).names
        .total,
    ).toBe(2);
    expect(
      (await repo.equipmentStatistics(WORKSPACE_A, { districtId: null, page: 1 })).names.total,
    ).toBe(0);
    const third = await repo.createEquipment(adminA, {
      ...input,
      organizationDistrictId: 'norin-tumani',
    });
    expect(third.organizationId).toBe(id);

    expect(
      await repo.updateOrganization(WORKSPACE_A, id, { name: '  Yangilangan klinika  ' }),
    ).toEqual({ id, name: 'Yangilangan klinika', districtId: 'norin-tumani' });
    expect(
      await repo.updateOrganization(WORKSPACE_A, id, {
        name: 'Yangilangan klinika',
        districtId: null,
      }),
    ).toEqual({ id, name: 'Yangilangan klinika', districtId: null });
    expect(
      (await repo.equipmentStatistics(WORKSPACE_A, { districtId: null, page: 1 })).names.items,
    ).toContainEqual({ name: 'UTT apparati', count: 2 });
    expect(
      (await repo.createEquipment(adminA, { ...input, organizationName: 'Yangilangan klinika' }))
        .organizationId,
    ).toBe(id);
    expect(await repo.getEquipment(WORKSPACE_B, foreign.id)).toMatchObject({
      organizationName: name,
      organizationDistrictId: 'norin-tumani',
    });
  });

  it('rejects a duplicate or unknown destination district without moving devices', async () => {
    const { repo, adminA } = await metricsFixture();
    const name = 'QA tuman klinikasi';
    const first = await repo.createEquipment(adminA, {
      ...intake(),
      organizationName: name,
      organizationDistrictId: 'chust-tumani',
    });
    const second = await repo.createEquipment(adminA, {
      ...intake(),
      organizationName: name,
      organizationDistrictId: 'chortoq-tumani',
    });
    await expect(
      repo.updateOrganization(WORKSPACE_A, first.organizationId!, {
        name: 'QA Tuman klinikasi',
        districtId: 'chortoq-tumani',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'ORGANIZATION_EXISTS' });
    await expect(
      repo.updateOrganization(WORKSPACE_A, first.organizationId!, {
        name: 'Changed name',
        districtId: 'invalid-tumani',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_DISTRICT' });
    expect(await repo.getEquipment(WORKSPACE_A, first.id)).toMatchObject({
      organizationName: name,
      organizationDistrictId: 'chust-tumani',
    });
    expect(await repo.getEquipment(WORKSPACE_A, second.id)).toMatchObject({
      organizationName: name,
      organizationDistrictId: 'chortoq-tumani',
    });
  });
});
