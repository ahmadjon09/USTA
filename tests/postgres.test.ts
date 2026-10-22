import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client, type Pool } from 'pg';
import { withPostgresRepository } from '@/lib/server/pg-repository';
import type { Equipment, User } from '@/lib/types';
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('PostgreSQL repository (disposable migrated database)', () => {
  const w1 = crypto.randomUUID(),
    w2 = crypto.randomUUID(),
    u1 = crypto.randomUUID(),
    u2 = crypto.randomUUID();
  let raw: Client, a: User, b: User, record: Equipment;
  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    raw = new Client({ connectionString: url });
    await raw.connect();
    await raw.query("INSERT INTO workspaces(id,name) VALUES($1,'Test one'),($2,'Test two')", [
      w1,
      w2,
    ]);
    const base = Number(String(Date.now()).slice(-8));
    for (const [wid, id, phone] of [
      [w1, u1, '+9989' + base],
      [w2, u2, '+9989' + (base + 1)],
    ])
      await raw.query(
        "INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role) VALUES($1,$2,'QA Admin',$3,'test-unused-hash','admin')",
        [id, wid, phone],
      );
    a = (await withPostgresRepository((repo) => repo.getUser(u1)))!;
    b = (await withPostgresRepository((repo) => repo.getUser(u2)))!;
  });
  afterAll(async () => {
    await raw?.end();
    const g = globalThis as typeof globalThis & { __xoltPool?: Pool };
    await g.__xoltPool?.end();
    g.__xoltPool = undefined;
  });
  it('atomically allocates an order and audit history', async () => {
    record = await withPostgresRepository((repo) =>
      repo.createEquipment(a, {
        name: "QA device'); DROP TABLE users; --",
        serialNumber: 'QA-SN-01',
        ownerName: 'Private Owner',
        phone: '+998901230001',
        organizationName: 'Original Org',
        issue: 'Does not turn on',
        photoId: null,
      }),
    );
    expect(record.orderNumber).toBe('000001');
    expect(record.publicToken).toMatch(/^[\w-]{32}$/);
    expect(record.logs).toHaveLength(1);
    expect(record.name).toContain('DROP TABLE');
  });
  it('isolates equipment and organizations between tenants', async () => {
    expect(await withPostgresRepository((repo) => repo.getEquipment(w2, record.id))).toBeNull();
    expect((await withPostgresRepository((repo) => repo.listEquipment(w2, {}))).total).toBe(0);
    expect(await withPostgresRepository((repo) => repo.organizations(w2))).toEqual([]);
  });
  it('updates autocomplete from current data, not historical stale values', async () => {
    record = await withPostgresRepository((repo) =>
      repo.updateEquipment(a, record.id, {
        version: record.version,
        organizationName: 'Updated Org',
        phone: '+998901230002',
      }),
    );
    expect(await withPostgresRepository((repo) => repo.organizations(w1, 'Original'))).toEqual([]);
    expect(
      (await withPostgresRepository((repo) => repo.organizations(w1, 'Updated')))[0].name,
    ).toBe('Updated Org');
    expect(await withPostgresRepository((repo) => repo.phoneSuggestions(w1, '1230001'))).toEqual(
      [],
    );
    expect(await withPostgresRepository((repo) => repo.phoneSuggestions(w1, '1230002'))).toEqual([
      '+998901230002',
    ]);
  });
  it('enforces optimistic locking', async () => {
    await expect(
      withPostgresRepository((repo) =>
        repo.updateEquipment(a, record.id, { version: 1, status: 'ready' }),
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it('records status changes and enforces required proof', async () => {
    record = await withPostgresRepository((repo) =>
      repo.updateEquipment(a, record.id, { version: record.version, status: 'ready' }),
    );
    await withPostgresRepository((repo) =>
      repo.updateWorkspace(w1, { name: 'Test one', city: 'Tashkent', requireHandoverPhoto: true }),
    );
    await expect(
      withPostgresRepository((repo) =>
        repo.updateEquipment(a, record.id, { version: record.version, status: 'returned' }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    const id = crypto.randomUUID();
    await withPostgresRepository((repo) =>
      repo.saveUpload({
        id,
        workspaceId: w1,
        ownerId: u1,
        kind: 'receipt',
        mime: 'image/jpeg',
        size: 100,
        url: 'https://i.ibb.co/test/proof.jpg',
      }),
    );
    record = await withPostgresRepository((repo) =>
      repo.updateEquipment(a, record.id, {
        version: record.version,
        status: 'returned',
        receiptId: id,
      }),
    );
    expect(record.returnedAt).not.toBeNull();
    expect(record.logs?.some((l) => l.toStatus === 'ready')).toBe(true);
    expect(record.logs?.some((l) => l.toStatus === 'returned')).toBe(true);
  });
  it('never exposes private fields in public status', async () => {
    const pub = await withPostgresRepository((repo) => repo.publicEquipment(record.publicToken));
    expect(pub).toHaveProperty('status', 'returned');
    for (const key of [
      'phone',
      'ownerName',
      'issue',
      'receiptUrl',
      'receiptId',
      'serialNumber',
      'photoUrl',
    ])
      expect(pub).not.toHaveProperty(key);
  });
  it('makes audit rows immutable at the database layer', async () => {
    await expect(
      raw.query("UPDATE repair_logs SET action='updated' WHERE equipment_id=$1", [record.id]),
    ).rejects.toThrow('append-only');
  });
  it('allocates unique sequence values under concurrent submissions', async () => {
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        withPostgresRepository((repo) =>
          repo.createEquipment(a, {
            name: 'Concurrent ' + i,
            serialNumber: 'SN' + i,
            ownerName: 'Owner',
            phone: '+998901234567',
            organizationName: 'Concurrent',
            issue: '',
            photoId: null,
          }),
        ),
      ),
    );
    expect(new Set(created.map((e) => e.orderNumber)).size).toBe(8);
    expect(created.map((e) => Number(e.orderNumber)).sort((a, b) => a - b)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });
  it('starts each workspace at 000001 independently', async () => {
    const eq = await withPostgresRepository((repo) =>
      repo.createEquipment(b, {
        name: 'Other workspace',
        serialNumber: 'SN2',
        ownerName: 'Other',
        phone: '+998901234567',
        organizationName: 'Org two',
        issue: '',
        photoId: null,
      }),
    );
    expect(eq.orderNumber).toBe('000001');
  });
  it('queries indexed list, aggregates, activity and keyset exports', async () => {
    expect(
      (await withPostgresRepository((repo) => repo.listEquipment(w1, { status: 'returned' })))
        .total,
    ).toBe(1);
    expect((await withPostgresRepository((repo) => repo.summary(w1))).total).toBe(9);
    expect((await withPostgresRepository((repo) => repo.activity(w1))).length).toBeGreaterThan(0);
    expect(
      (await withPostgresRepository((repo) => repo.exportPage(w1, null, new Date().toISOString())))
        .items,
    ).toHaveLength(9);
  });
  it('protects the last active administrator', async () => {
    await expect(
      raw.query('UPDATE users SET is_active=false WHERE id=$1', [u1]),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
