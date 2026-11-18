import { describe, expect, it } from 'vitest';
import { readMigration, readSchemaUpTo } from './d1-harness';
import { createD1Shim } from './d1-shim';
import { translate } from '@/lib/i18n';
import { repairStageDates } from '@/lib/utils';

// "Tuzatilmadi": the second way a repair stage can end. These tests cover the
// three layers that must agree on it - the date rules shared by both
// repositories, the database migration that introduces the status on top of an
// existing deployment, and the wording in both scripts.

const stage = { repairedAt: null, unrepairedAt: null, returnedAt: null };
const NOW = '2026-11-16T09:00:00.000Z';

describe('repair stage dates', () => {
  it('stamps one date per outcome and clears them when the device is reopened', () => {
    expect(repairStageDates('repairing', stage, NOW)).toEqual({
      repairedAt: null,
      unrepairedAt: null,
      returnedAt: null,
    });
    expect(repairStageDates('ready', stage, NOW)).toEqual({
      repairedAt: NOW,
      unrepairedAt: null,
      returnedAt: null,
    });
    expect(repairStageDates('unrepaired', stage, NOW)).toEqual({
      repairedAt: null,
      unrepairedAt: NOW,
      returnedAt: null,
    });

    // Switching the outcome replaces the date instead of keeping both, so a
    // device is never recorded as fixed and unfixable at the same time.
    const later = '2026-11-17T09:00:00.000Z';
    const unfixable = repairStageDates('unrepaired', stage, NOW);
    expect(repairStageDates('ready', unfixable, later)).toEqual({
      repairedAt: later,
      unrepairedAt: null,
      returnedAt: null,
    });
    const fixed = repairStageDates('ready', stage, NOW);
    expect(repairStageDates('unrepaired', fixed, later)).toEqual({
      repairedAt: null,
      unrepairedAt: later,
      returnedAt: null,
    });
    expect(repairStageDates('repairing', fixed, later)).toEqual({
      repairedAt: null,
      unrepairedAt: null,
      returnedAt: null,
    });
  });

  it('keeps the recorded outcome when the device is handed over', () => {
    const fixed = repairStageDates('ready', stage, NOW);
    expect(repairStageDates('returned', fixed, '2026-11-18T09:00:00.000Z')).toEqual({
      repairedAt: NOW,
      unrepairedAt: null,
      returnedAt: '2026-11-18T09:00:00.000Z',
    });

    const unfixable = repairStageDates('unrepaired', stage, NOW);
    expect(repairStageDates('returned', unfixable, '2026-11-18T09:00:00.000Z')).toEqual({
      repairedAt: null,
      unrepairedAt: NOW,
      returnedAt: '2026-11-18T09:00:00.000Z',
    });

    // An old client jumping straight to `returned` still satisfies the database
    // constraint: the stage closes as fixed at the moment of the handover.
    expect(repairStageDates('returned', stage, NOW)).toEqual({
      repairedAt: NOW,
      unrepairedAt: null,
      returnedAt: NOW,
    });
  });
});

describe('migration 0011 (unrepaired status) on an existing database', () => {
  /**
   * The migration rebuilds `equipment` and `repair_logs` because SQLite cannot
   * edit a CHECK constraint. Applied to a database that already holds orders,
   * galleries and audit history, it must keep all of it and leave every foreign
   * key pointing at the rebuilt tables.
   */
  it('keeps rows, rowids, indexes, triggers and foreign keys intact', () => {
    const shim = createD1Shim();
    const db = shim.raw;
    shim.apply(readSchemaUpTo('0011'));
    const now = '2026-10-20T08:00:00.000Z';
    db.exec(`
      INSERT INTO workspaces(id,name,city,require_handover_photo,data_version,created_at)
        VALUES('w1','Alpha servis','Toshkent',1,7,'${now}');
      INSERT INTO workspace_counters(workspace_id,last_order) VALUES('w1',2);
      INSERT INTO users(id,workspace_id,full_name,phone,password_hash,role,is_active,created_at,updated_at)
        VALUES('u1','w1','Alpha Admin','+998901110001','x','admin',1,'${now}','${now}');
      INSERT INTO uploads(id,workspace_id,owner_id,kind,url,mime,size_bytes,created_at)
        VALUES('up1','w1','u1','equipment','https://i.ibb.co/a.jpg','image/jpeg',4,'${now}'),
              ('up2','w1','u1','receipt','https://i.ibb.co/b.jpg','image/jpeg',4,'${now}');
      INSERT INTO equipment(id,workspace_id,order_no,short_id,public_token,name,serial_number,owner_name,phone,
        organization_id,issue,kind,status,photo_id,receipt_id,breakdown_at,repaired_at,returned_at,created_by,version,
        created_at,updated_at,search_text,created_by_name,repair_note,accessories)
        VALUES('e1','w1',1,'UXA001','tok1','iPhone 13','SN1','Akmal','+998901234567',NULL,'Ekran','phone','repairing',
          'up1',NULL,'${now}',NULL,NULL,'u1',3,'${now}','${now}','iphone','Alpha Admin','','[]'),
              ('e2','w1',2,'UXA002','tok2','EKG','SN2','Nodira','+998901234568',NULL,'Tasvir','other','returned',
          NULL,'up2','${now}','${now}','${now}','u1',5,'${now}','${now}','ekg','Alpha Admin','Almashtirildi','[]');
      INSERT INTO equipment_images(workspace_id,equipment_id,upload_id,kind,position,created_at)
        VALUES('w1','e1','up1','equipment',0,'${now}'),('w1','e2','up2','receipt',0,'${now}');
      INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
        VALUES('l1','w1','e1','u1','Alpha Admin','created',NULL,'repairing','{}','${now}'),
              ('l2','w1','e2','u1','Alpha Admin','created',NULL,'repairing','{}','${now}'),
              ('l3','w1','e2','u1','Alpha Admin','status_changed','repairing','returned','{"a":1}','${now}');
    `);

    const before = {
      equipment: db.prepare('SELECT COUNT(*) c FROM equipment').get() as { c: number },
      logs: db.prepare('SELECT COUNT(*) c FROM repair_logs').get() as { c: number },
      images: db.prepare('SELECT COUNT(*) c FROM equipment_images').get() as { c: number },
      history: db
        .prepare('SELECT rowid,id,to_status,changes FROM repair_logs ORDER BY rowid')
        .all() as unknown[],
      note: db.prepare(`SELECT repair_note,accessories FROM equipment WHERE id='e2'`).get(),
    };

    shim.apply(readMigration('0011_unrepaired_status.sql'));

    expect((db.prepare('SELECT COUNT(*) c FROM equipment').get() as { c: number }).c).toBe(
      before.equipment.c,
    );
    expect((db.prepare('SELECT COUNT(*) c FROM equipment_images').get() as { c: number }).c).toBe(
      before.images.c,
    );
    // Append-only history: same rows, same rowid order, same payload.
    expect(
      db.prepare('SELECT rowid,id,to_status,changes FROM repair_logs ORDER BY rowid').all(),
    ).toEqual(before.history as never[]);
    expect((db.prepare('SELECT COUNT(*) c FROM repair_logs').get() as { c: number }).c).toBe(
      before.logs.c,
    );
    expect(db.prepare(`SELECT repair_note,accessories FROM equipment WHERE id='e2'`).get()).toEqual(
      before.note,
    );

    // No temporary table survives and the children point at the rebuilt parent.
    const tables = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]
    ).map((row) => row.name);
    expect(tables).not.toContain('equipment_old');
    expect(tables).not.toContain('repair_logs_old');
    expect(tables).not.toContain('equipment_images_old');
    for (const child of ['repair_logs', 'equipment_images']) {
      const parents = (
        db.prepare(`SELECT "table" AS parent FROM pragma_foreign_key_list('${child}')`).all() as {
          parent: string;
        }[]
      ).map((row) => row.parent);
      expect(parents).toContain('equipment');
      expect(parents.some((parent) => parent.endsWith('_old'))).toBe(false);
    }
    // Indexes and triggers were recreated under their original names.
    const indexes = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='equipment' AND name NOT LIKE 'sqlite_%'`,
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexes.sort()).toEqual(
      [
        'equipment_active_created_idx',
        'equipment_created_idx',
        'equipment_org_idx',
        'equipment_phone_idx',
        'equipment_recent_idx',
        'equipment_returned_idx',
        'equipment_status_idx',
      ].sort(),
    );
    const triggers = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='equipment'`)
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(triggers.sort()).toEqual(
      [
        'equipment_handover_photo',
        'equipment_revision_delete',
        'equipment_revision_insert',
        'equipment_revision_update',
      ].sort(),
    );
    expect(
      (
        db
          .prepare(`SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='repair_logs'`)
          .all() as { name: string }[]
      ).map((row) => row.name),
    ).toEqual(['repair_logs_no_update']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });

    // The new status works, the old invariants still bite, and the rebuild kept
    // the workspace revision trigger alive (7 -> bumped by the migration).
    db.exec(`UPDATE equipment SET status='unrepaired',unrepaired_at='${now}' WHERE id='e1'`);
    expect(
      db.prepare(`SELECT status,repaired_at,unrepaired_at FROM equipment WHERE id='e1'`).get(),
    ).toEqual({ status: 'unrepaired', repaired_at: null, unrepaired_at: now });
    expect(() => db.exec(`UPDATE equipment SET status='ready' WHERE id='e1'`)).toThrow(/CHECK/);
    // Handing the device over without a photo is still refused by the trigger.
    expect(() =>
      db.exec(
        `UPDATE equipment SET status='returned',returned_at='${now}',receipt_id=NULL WHERE id='e1'`,
      ),
    ).toThrow(/HANDOVER_PHOTO_REQUIRED/);
    db.exec(
      `UPDATE equipment SET status='returned',returned_at='${now}',receipt_id='up2' WHERE id='e1'`,
    );
    expect(
      db.prepare(`SELECT status,repaired_at,unrepaired_at FROM equipment WHERE id='e1'`).get(),
    ).toEqual({ status: 'returned', repaired_at: null, unrepaired_at: now });
    // The audit trail accepts the new status as a from/to value.
    db.exec(
      `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
       VALUES('l4','w1','e1','u1','Alpha Admin','status_changed','repairing','unrepaired','{}','${now}')`,
    );
    expect(
      (db.prepare(`SELECT to_status FROM repair_logs WHERE id='l4'`).get() as { to_status: string })
        .to_status,
    ).toBe('unrepaired');
    shim.dispose();
  });
});

describe('unrepaired wording', () => {
  it('names the status, the checkbox, the reason and the customer message in both scripts', () => {
    expect(translate('latn', 'unrepaired')).toBe('Tuzatilmadi');
    expect(translate('latn', 'unrepairedCheck')).toBe('Tuzatilmadi');
    expect(translate('latn', 'unrepairedHint')).toBe('Qurilmani ta’mirlab bo‘lmadi');
    expect(translate('latn', 'unrepairedReason')).toBe('Ta’mirlanmaganining sababi');
    expect(translate('latn', 'unrepairedDate')).toBe('Ta’mir imkonsiz deb topilgan sana');
    expect(translate('latn', 'historyUnrepairedTitle')).toBe('Qurilma ta’mirlanmadi');
    expect(translate('latn', 'publicUnrepaired')).toContain('ta’mirlab bo‘lmadi');

    expect(translate('cyrl', 'unrepaired')).toBe('Тузатилмади');
    expect(translate('cyrl', 'unrepairedCheck')).toBe('Тузатилмади');
    expect(translate('cyrl', 'unrepairedReason')).toBe('Таъмирланмаганининг сабаби');
    expect(translate('cyrl', 'historyUnrepairedTitle')).toBe('Қурилма таъмирланмади');
  });
});
