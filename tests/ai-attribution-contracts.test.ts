import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readMigration, readSchema, readSchemaUpTo } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { createD1Repository } from '@/lib/server/d1-repository';
import type { D1Database } from '@/lib/server/env';
import type { User } from '@/lib/types';

const WORKSPACE = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const ADMIN = 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1';
const SECOND_ADMIN = 'b1b1b1b1-1111-4111-8111-b1b1b1b1b1b1';

let shim: ReturnType<typeof createD1Shim>;
let db: D1Database;
let repo: ReturnType<typeof createD1Repository>;
let admin: User;
let secondAdmin: User;

beforeAll(async () => {
  shim = createD1Shim();
  db = shim.database;
  shim.apply(readSchema());
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at)
       VALUES(?,?,?,?,1,?)`,
    )
    .bind(WORKSPACE, 'Audit servis', 'Toshkent', 0, now)
    .run();
  await db
    .prepare('INSERT INTO workspace_counters(workspace_id,last_order) VALUES(?,0)')
    .bind(WORKSPACE)
    .run();
  await db
    .prepare(
      `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at)
       VALUES(?,?,?,?, 'x','admin',1,?,?),(?,?,?,?, 'x','admin',1,?,?)`,
    )
    .bind(
      ADMIN,
      WORKSPACE,
      'Alpha Admin',
      '+998901110001',
      now,
      now,
      SECOND_ADMIN,
      WORKSPACE,
      'Beta Admin',
      '+998901110002',
      now,
      now,
    )
    .run();
  repo = createD1Repository(db);
  admin = (await repo.getUser(ADMIN))!;
  secondAdmin = (await repo.getUser(SECOND_ADMIN))!;
});

afterAll(() => shim?.dispose());

describe('AI attribution and contract correction', () => {
  it('keeps the MCP account, person and every review action', async () => {
    const device = await repo.createEquipment(admin, {
      name: 'Mindray DP-10',
      phone: '+998901234567',
      organizationName: '',
      issue: 'Ekran yonmayapti',
      photoId: null,
    });
    await repo.updateEquipmentAi(
      WORKSPACE,
      device.id,
      { modelAi: 'Mindray DP-10 Ultra', descriptionAi: 'Qora rangli apparat' },
      'chatgpt-mcp',
      { actor: admin, clientId: 'mcp_chatgpt', clientName: 'ChatGPT' },
    );
    const drafted = (await repo.getEquipment(WORKSPACE, device.id))!;
    expect(drafted).toMatchObject({
      aiActorName: 'Alpha Admin',
      aiActorPhone: '+998901110001',
      aiClientId: 'mcp_chatgpt',
      aiClientName: 'ChatGPT',
    });
    expect(drafted.aiActions).toHaveLength(1);
    expect(drafted.aiActions?.[0]).toMatchObject({
      action: 'draft',
      actorName: 'Alpha Admin',
      clientName: 'ChatGPT',
    });

    const approved = await repo.approveEquipmentAi(admin, device.id);
    expect(approved.equipment.aiReviewerName).toBe('Alpha Admin');
    expect(approved.equipment.aiActions?.map((action) => action.action)).toEqual([
      'approved',
      'draft',
    ]);
    expect(approved.equipment.aiActions?.[0]).toMatchObject({
      actorName: 'Alpha Admin',
      source: 'web-app',
      clientId: null,
    });
  });

  it('keeps workers read-only for AI writes and review while administrators retain the audit trail', async () => {
    const device = await repo.createEquipment(admin, {
      name: 'Worker read device',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    await repo.updateEquipmentAi(
      WORKSPACE,
      device.id,
      { modelAi: 'Read-only model', descriptionAi: null },
      'chatgpt-mcp',
      { actor: admin },
    );
    const worker = { ...admin, role: 'worker' as const };
    await expect(
      repo.updateEquipmentAi(
        WORKSPACE,
        device.id,
        { modelAi: 'Worker write', descriptionAi: null },
        'chatgpt-mcp',
        { actor: worker },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(repo.approveEquipmentAi(worker, device.id)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    await expect(repo.rejectEquipmentAi(worker, device.id)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    await expect(
      repo.saveTopicContract(WORKSPACE, device.id, { issued: true }, worker),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect((await repo.getEquipment(WORKSPACE, device.id))!.aiStatus).toBe('draft');
    expect(await repo.getTopicContract(WORKSPACE, device.id)).toBeNull();
  });

  it('upgrades a populated 0020 database without losing legacy AI or contract data', async () => {
    const prior = createD1Shim();
    try {
      prior.apply(readSchemaUpTo('0021_ai_attribution_and_contract_audit.sql'));
      const now = new Date().toISOString();
      await prior.database
        .prepare(
          `INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at)
           VALUES(?,?,?,?,1,?)`,
        )
        .bind(WORKSPACE, 'Legacy servis', 'Toshkent', 0, now)
        .run();
      await prior.database
        .prepare('INSERT INTO workspace_counters(workspace_id,last_order) VALUES(?,0)')
        .bind(WORKSPACE)
        .run();
      await prior.database
        .prepare(
          `INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at)
           VALUES(?,?,?,?, 'x','admin',1,?,?)`,
        )
        .bind(ADMIN, WORKSPACE, 'Alpha Admin', '+998901110001', now, now)
        .run();
      const older = createD1Repository(prior.database);
      const olderAdmin = (await older.getUser(ADMIN))!;
      const device = await older.createEquipment(olderAdmin, {
        name: 'Legacy device',
        phone: '+998901234567',
        organizationName: '',
        issue: '',
        photoId: null,
      });
      await older.updateEquipmentAi(
        WORKSPACE,
        device.id,
        { modelAi: 'Legacy AI', descriptionAi: null },
        'chatgpt-mcp',
      );
      await older.saveTopicContract(
        WORKSPACE,
        device.id,
        { issued: true, note: 'Eski shartnoma' },
        olderAdmin,
      );

      prior.apply(readMigration('0021_ai_attribution_and_contract_audit.sql'));
      const upgraded = createD1Repository(prior.database);
      const legacy = (await upgraded.getEquipment(WORKSPACE, device.id))!;
      expect(legacy.modelAi).toBe('Legacy AI');
      expect(legacy.aiActorName).toBeNull();
      expect(legacy.aiActions).toEqual([]);
      expect(await upgraded.getTopicContract(WORKSPACE, device.id)).toMatchObject({
        note: 'Eski shartnoma',
      });
      expect(prior.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      prior.dispose();
    }
  });

  it('records a rejection and corrects/reissues a contract with an administrator snapshot', async () => {
    const device = await repo.createEquipment(admin, {
      name: 'HP LaserJet',
      phone: '+998901234567',
      organizationName: '',
      issue: '',
      photoId: null,
    });
    await repo.updateEquipmentAi(
      WORKSPACE,
      device.id,
      { modelAi: 'HP LaserJet Pro', descriptionAi: null },
      'chatgpt-mcp',
      { actor: secondAdmin, clientId: 'mcp_claude', clientName: 'Claude' },
    );
    const rejected = await repo.rejectEquipmentAi(secondAdmin, device.id);
    expect(rejected.aiReviewerName).toBe('Beta Admin');
    expect(rejected.aiActions?.[0]).toMatchObject({
      action: 'rejected',
      actorName: 'Beta Admin',
      clientId: null,
    });

    const first = await repo.saveTopicContract(
      WORKSPACE,
      device.id,
      { issued: true, note: 'Birinchi nusxa' },
      admin,
    );
    expect(first).toMatchObject({ issuedByName: 'Alpha Admin' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const edited = await repo.saveTopicContract(
      WORKSPACE,
      device.id,
      { issued: true, note: 'Tuzatilgan izoh' },
      secondAdmin,
    );
    expect(edited).toMatchObject({
      issuedAt: first?.issuedAt,
      issuedByName: 'Alpha Admin',
      updatedByName: 'Beta Admin',
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const corrected = await repo.saveTopicContract(
      WORKSPACE,
      device.id,
      { issued: true, note: 'Qayta berilgan', correct: true },
      secondAdmin,
    );
    expect(corrected?.issuedAt).not.toBe(edited?.issuedAt);
    expect(corrected).toMatchObject({ issuedByName: 'Beta Admin' });

    const issued = await repo.topicMessages(admin, { contract: 'issued', limit: 10 });
    expect(issued.items.some((item) => item.id === device.id)).toBe(true);
    expect(issued.items.find((item) => item.id === device.id)?.aiClientName).toBe('Claude');
    await repo.saveTopicContract(WORKSPACE, device.id, { issued: false }, secondAdmin);
    expect(await repo.getTopicContract(WORKSPACE, device.id)).toBeNull();
    expect(
      (await repo.topicMessages(admin, { contract: 'issued', limit: 10 })).items.some(
        (item) => item.id === device.id,
      ),
    ).toBe(false);
  });
});
