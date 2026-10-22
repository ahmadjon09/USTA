import 'server-only';
import type { Repository } from './repository';
import type { D1Database, D1PreparedStatement } from './env';
import type {
  Equipment,
  EquipmentInput,
  EquipmentUpdate,
  EquipmentStatus,
  ListQuery,
  Organization,
  PublicEquipment,
  RepairLog,
  Summary,
  Upload,
  User,
  UserCredential,
  Workspace,
} from '@/lib/types';
import { assert } from './errors';
import { inferKind } from '@/lib/utils';
import { randomId, shortId } from './ids';

// Cloudflare D1 (SQLite) implementation.
//
// D1 has no interactive transactions (`BEGIN`/`COMMIT` do not work over the
// binding). Every write that must be atomic is expressed as `db.batch([...])`,
// which is a single implicit transaction and rolls back as a unit. Anything the
// previous PostgreSQL schema guaranteed with trigger functions (append-only
// history, last active administrator, handover photo, data revision) is still
// enforced in SQL — see db/d1/migrations/0001_init.sql.
//
// Free-plan constraints that shaped the code:
//   * 50 queries per Worker invocation — every method here stays far below.
//   * 100 bound parameters per statement — inserts bind at most 18.
//   * 10 ms CPU per request — no per-row JavaScript loops over result sets.

const iso = () => new Date().toISOString();
const ORDER_LENGTH = 1_000_000;
const orderSql = `CASE WHEN e.order_no < ${ORDER_LENGTH} THEN printf('%06d', e.order_no) ELSE CAST(e.order_no AS TEXT) END`;

const equipmentSelect = `SELECT e.id,e.short_id AS "shortId",e.public_token AS "publicToken",${orderSql} AS "orderNumber",
 e.name,e.serial_number AS "serialNumber",e.owner_name AS "ownerName",e.phone,e.organization_id AS "organizationId",coalesce(o.name,'') AS "organizationName",
 e.issue,e.status,e.kind,e.photo_id AS "photoId",coalesce(p.path,p.url) AS "photoUrl",e.receipt_id AS "receiptId",coalesce(r.path,r.url) AS "receiptUrl",
 e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.updated_at AS "updatedAt",e.repaired_at AS "repairedAt",e.returned_at AS "returnedAt",e.version,u.full_name AS "createdByName"
 FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id
 LEFT JOIN uploads p ON p.id=e.photo_id AND p.workspace_id=e.workspace_id LEFT JOIN uploads r ON r.id=e.receipt_id AND r.workspace_id=e.workspace_id
 JOIN users u ON u.id=e.created_by AND u.workspace_id=e.workspace_id`;

const userSelect = `SELECT u.id,u.workspace_id AS "workspaceId",u.full_name AS "fullName",u.phone,u.role,u.is_active AS active,u.created_at AS "createdAt",coalesce(a.path,a.url) AS "avatarUrl" FROM users u LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id`;

const logSelect = `SELECT l.id,l.equipment_id AS "equipmentId",e.name AS "equipmentName",${orderSql} AS "orderNumber",l.actor_name AS "actorName",l.action,l.from_status AS "fromStatus",l.to_status AS "toStatus",l.created_at AS "createdAt",l.changes FROM repair_logs l JOIN equipment e ON e.id=l.equipment_id AND e.workspace_id=l.workspace_id`;

/** Escape LIKE wildcards; SQLite treats `\` as the escape character here. */
function like(value: string) {
  return '%' + value.replace(/[\\%_]/g, '\\$&') + '%';
}

const searchText = (name: string, serial: string, owner: string, phone: string, short: string) =>
  [name, serial, owner, phone, short].join(' ').toLowerCase();

const normalize = (name: string) => name.trim().toLowerCase();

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
    action: row.action as RepairLog['action'],
    fromStatus: (row.fromStatus as EquipmentStatus | null) ?? null,
    toStatus: row.toStatus as EquipmentStatus,
    createdAt: row.createdAt as string,
    changes,
  };
}

export class D1Repository implements Repository {
  constructor(private db: D1Database) {}

  async getWorkspace(id: string) {
    const row = await this.db
      .prepare(
        `SELECT id,name,city,require_handover_photo AS "requireHandoverPhoto",data_version AS "dataVersion" FROM workspaces WHERE id=?`,
      )
      .bind(id)
      .first<Row>();
    assert(row, 404, 'Ish maydoni topilmadi');
    return workspace(row);
  }

  async updateWorkspace(id: string, input: Omit<Workspace, 'id' | 'dataVersion'>) {
    await this.db
      .prepare(
        'UPDATE workspaces SET name=?,city=?,require_handover_photo=?,data_version=data_version+1 WHERE id=?',
      )
      .bind(input.name, input.city, input.requireHandoverPhoto ? 1 : 0, id)
      .run();
    return this.getWorkspace(id);
  }

  async userByPhone(phone: string) {
    const row = await this.db
      .prepare(
        `SELECT u.id,u.workspace_id AS "workspaceId",u.full_name AS "fullName",u.phone,u.role,u.is_active AS active,u.created_at AS "createdAt",coalesce(a.path,a.url) AS "avatarUrl",u.password_hash AS "passwordHash" FROM users u LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id WHERE u.phone=?`,
      )
      .bind(phone)
      .first<Row>();
    return row ? ({ ...user(row), passwordHash: row.passwordHash as string } as UserCredential) : null;
  }

  async getUser(id: string) {
    const row = await this.db
      .prepare(userSelect + ' WHERE u.id=?')
      .bind(id)
      .first<Row>();
    return row ? user(row) : null;
  }

  async session(id: string) {
    const row = await this.db
      .prepare(
        `SELECT s.expires_at AS "expiresAt",u.id AS "userId" FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>? AND u.is_active=1`,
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

  async listEquipment(workspaceId: string, query: ListQuery) {
    const params: unknown[] = [workspaceId];
    let where = ' WHERE e.workspace_id=?';
    if (query.status) {
      params.push(query.status);
      where += ' AND e.status=?';
    }
    if (query.search) {
      const pattern = like(query.search.toLowerCase());
      where += ` AND (e.search_text LIKE ? ESCAPE '\\' OR o.normalized_name LIKE ? ESCAPE '\\' OR printf('%06d', e.order_no) LIKE ? ESCAPE '\\')`;
      params.push(pattern, pattern, pattern);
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
    const rows = await this.db
      .prepare(
        equipmentSelect +
          where +
          ` ORDER BY e.order_no ${query.sort === 'oldest' ? 'ASC' : 'DESC'} LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, (page - 1) * pageSize)
      .all<Row>();
    return {
      items: rows.results.map((r) => r as unknown as Equipment),
      total: Number(countRow?.total ?? 0),
      page,
      pageSize,
    };
  }

  async getEquipment(workspaceId: string, id: string) {
    const row = await this.db
      .prepare(equipmentSelect + ' WHERE e.workspace_id=? AND e.id=?')
      .bind(workspaceId, id)
      .first<Row>();
    if (!row) return null;
    const logs = await this.db
      .prepare(logSelect + ' WHERE l.workspace_id=? AND l.equipment_id=? ORDER BY l.created_at DESC,l.rowid DESC')
      .bind(workspaceId, id)
      .all<Row>();
    return {
      ...(row as unknown as Equipment),
      logs: logs.results.map(repairLog),
    };
  }

  async findByCode(workspaceId: string, code: string) {
    const row = await this.db
      .prepare(
        `SELECT id FROM equipment WHERE workspace_id=? AND (short_id=? OR public_token=? OR CAST(order_no AS TEXT)=? OR id=? OR printf('%06d', order_no)=?) LIMIT 1`,
      )
      .bind(workspaceId, code, code, code, code, code)
      .first<{ id: string }>();
    return row ? this.getEquipment(workspaceId, row.id) : null;
  }

  async publicEquipment(token: string) {
    const row = await this.db
      .prepare(
        `SELECT e.id,e.workspace_id AS "workspaceId",e.short_id AS "shortId",${orderSql} AS "orderNumber",e.name,e.status,e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.repaired_at AS "repairedAt",e.returned_at AS "returnedAt",w.name AS "workspaceName",e.photo_id AS "photoId" FROM equipment e JOIN workspaces w ON w.id=e.workspace_id WHERE e.public_token=?`,
      )
      .bind(token)
      .first<Row & { photoId?: string | null }>();
    if (!row) return null;
    const { photoId, ...rest } = row;
    return {
      ...(rest as unknown as PublicEquipment & { id: string; workspaceId: string }),
      photoUrl: photoId ? `/api/public/${token}/photo` : null,
    };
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
         WHERE e.public_token=?`,
      )
      .bind(token)
      .first<Upload>();
    return row ? { ...row, size: Number(row.size) } : null;
  }

  /**
   * Insert-or-reuse an organization by its normalized name.
   * `DO NOTHING` keeps the original casing, and skips the revision trigger when
   * the organization already exists (the common path).
   */
  private async organization(workspaceId: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const now = iso();
    const inserted = await this.db
      .prepare(
        `INSERT INTO organizations(id,workspace_id,name,normalized_name,created_at,updated_at)
         VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id,normalized_name) DO NOTHING RETURNING id`,
      )
      .bind(crypto.randomUUID(), workspaceId, trimmed, normalize(trimmed), now, now)
      .first<{ id: string }>();
    if (inserted) return inserted.id;
    const existing = await this.db
      .prepare('SELECT id FROM organizations WHERE workspace_id=? AND normalized_name=?')
      .bind(workspaceId, normalize(trimmed))
      .first<{ id: string }>();
    return existing?.id ?? null;
  }

  private async validUpload(
    workspaceId: string,
    id: string | null | undefined,
    kind: Upload['kind'],
  ) {
    if (!id) return;
    const row = await this.db
      .prepare('SELECT id FROM uploads WHERE workspace_id=? AND id=? AND kind=?')
      .bind(workspaceId, id, kind)
      .first<{ id: string }>();
    assert(row, 400, 'Rasm topilmadi yoki turi noto‘g‘ri');
  }

  async createEquipment(user: User, input: EquipmentInput) {
    await this.validUpload(user.workspaceId, input.photoId, 'equipment');
    const orgId = await this.organization(user.workspaceId, input.organizationName);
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
      breakdownAt = input.breakdownAt ? new Date(input.breakdownAt).toISOString() : createdAt;
    const insert = this.db.prepare(
      `INSERT INTO equipment(id,workspace_id,order_no,short_id,public_token,name,serial_number,owner_name,phone,organization_id,issue,kind,status,photo_id,breakdown_at,created_by,created_at,updated_at,search_text)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'repairing',?,?,?,?,?,?)`,
    );
    const log = this.db.prepare(
      `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
       VALUES(?,?,?,?,?,'created',NULL,'repairing',?,?)`,
    );
    // One implicit transaction: equipment row + its first audit entry.
    await this.db.batch([
      insert.bind(
        id,
        user.workspaceId,
        orderNo,
        short,
        randomId(24),
        input.name,
        input.serialNumber,
        input.ownerName,
        input.phone,
        orgId,
        input.issue,
        kind,
        input.photoId,
        breakdownAt,
        user.id,
        createdAt,
        createdAt,
        searchText(input.name, input.serialNumber, input.ownerName, input.phone, short),
      ),
      log.bind(
        crypto.randomUUID(),
        user.workspaceId,
        id,
        user.id,
        user.fullName,
        JSON.stringify({ after: { status: 'repairing', name: input.name } }),
        createdAt,
      ),
    ]);
    return (await this.getEquipment(user.workspaceId, id))!;
  }

  async updateEquipment(user: User, id: string, input: EquipmentUpdate) {
    const current = await this.getEquipment(user.workspaceId, id);
    assert(current, 404, 'Qurilma topilmadi');
    assert(
      current.version === input.version,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    const orgId =
      input.organizationName === undefined
        ? current.organizationId
        : await this.organization(user.workspaceId, input.organizationName);
    const photoId = input.photoId === undefined ? current.photoId : input.photoId,
      receiptId = input.receiptId === undefined ? current.receiptId : input.receiptId;
    await this.validUpload(user.workspaceId, photoId, 'equipment');
    await this.validUpload(user.workspaceId, receiptId, 'receipt');
    const status: EquipmentStatus = input.status ?? current.status,
      w = await this.getWorkspace(user.workspaceId);
    assert(
      !(status === 'returned' && w.requireHandoverPhoto && !receiptId),
      400,
      'Topshirish rasmi majburiy',
    );
    const now = iso();
    const repairedAt = status === 'repairing' ? null : (current.repairedAt ?? now),
      returnedAt = status === 'returned' ? (current.returnedAt ?? now) : null;
    const name = input.name ?? current.name,
      serialNumber = input.serialNumber ?? current.serialNumber,
      ownerName = input.ownerName ?? current.ownerName,
      phone = input.phone ?? current.phone,
      issue = input.issue ?? current.issue,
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
    diff('organizationId', current.organizationId, orgId);
    diff('photoId', current.photoId, photoId);
    diff('receiptId', current.receiptId, receiptId);
    const action: RepairLog['action'] =
      current.status === status ? 'updated' : 'status_changed';
    const changes = JSON.stringify({ before, after });

    const update = this.db.prepare(
      `UPDATE equipment SET name=?,serial_number=?,owner_name=?,phone=?,organization_id=?,issue=?,photo_id=?,receipt_id=?,status=?,breakdown_at=?,repaired_at=?,returned_at=?,kind=?,search_text=?,version=version+1,updated_at=?
       WHERE workspace_id=? AND id=? AND version=? RETURNING id`,
    );
    // The audit row is only written when the guarded UPDATE actually applied,
    // so a version conflict can never produce a false history entry.
    const log = this.db.prepare(
      `INSERT INTO repair_logs(id,workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes,created_at)
       SELECT ?,?,?,?,?,?,?,?,?,?
       WHERE EXISTS(SELECT 1 FROM equipment WHERE workspace_id=? AND id=? AND version=?)`,
    );
    const [updated] = await this.db.batch<{ id: string }>([
      update.bind(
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
        returnedAt,
        kind,
        searchText(name, serialNumber, ownerName, phone, short),
        now,
        user.workspaceId,
        id,
        input.version,
      ),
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
        user.workspaceId,
        id,
        nextVersion,
      ),
    ]);
    // D1 does not report a reliable per-statement `meta.changes` inside a
    // batch, so the guarded UPDATE proves it applied by returning the row.
    assert(
      updated.results.length === 1,
      409,
      'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
      'VERSION_CONFLICT',
    );
    return (await this.getEquipment(user.workspaceId, id))!;
  }

  async organizations(workspaceId: string, query = '') {
    const rows = await this.db
      .prepare(
        `SELECT o.id,o.name,COUNT(e.id) AS "equipmentCount" FROM organizations o JOIN equipment e ON e.organization_id=o.id AND e.workspace_id=o.workspace_id
         WHERE o.workspace_id=? AND o.normalized_name LIKE ? ESCAPE '\\' GROUP BY o.id,o.name ORDER BY COUNT(e.id) DESC,o.name LIMIT 100`,
      )
      .bind(workspaceId, like(query.toLowerCase()))
      .all<Organization>();
    return rows.results.map((r) => ({ ...r, equipmentCount: Number(r.equipmentCount) }));
  }

  async renameOrganization(workspaceId: string, id: string, name: string) {
    const result = await this.db
      .prepare(
        'UPDATE organizations SET name=?,normalized_name=?,updated_at=? WHERE workspace_id=? AND id=? RETURNING id',
      )
      .bind(name.trim(), normalize(name), iso(), workspaceId, id)
      .first<{ id: string }>();
    assert(result, 404, 'Tashkilot topilmadi');
  }

  async phoneSuggestions(workspaceId: string, query: string) {
    const rows = await this.db
      .prepare(
        `SELECT DISTINCT phone FROM equipment WHERE workspace_id=? AND phone LIKE ? ESCAPE '\\' ORDER BY phone LIMIT 8`,
      )
      .bind(workspaceId, like(query.replace(/[^\d+]/g, '')))
      .all<{ phone: string }>();
    return rows.results.map((r) => r.phone);
  }

  async summary(workspaceId: string) {
    const month = dayStart(todayKey().slice(0, 8) + '01');
    const totals = await this.db
      .prepare(
        `SELECT COUNT(*) AS total,
          SUM(CASE WHEN status='repairing' THEN 1 ELSE 0 END) AS repairing,
          SUM(CASE WHEN status='ready' THEN 1 ELSE 0 END) AS ready,
          SUM(CASE WHEN status='returned' THEN 1 ELSE 0 END) AS returned,
          SUM(CASE WHEN created_at>=? THEN 1 ELSE 0 END) AS "thisMonth"
         FROM equipment WHERE workspace_id=?`,
      )
      .bind(month, workspaceId)
      .first<Record<string, number>>();
    const days = Array.from({ length: 7 }, (_, i) =>
      new Date(Date.now() + 5 * 3_600_000 - (6 - i) * 86_400_000).toISOString().slice(0, 10),
    );
    const since = dayStart(days[0]);
    const received = await this.db
      .prepare(
        `SELECT date(created_at,'+5 hours') AS day,COUNT(*) AS count FROM equipment WHERE workspace_id=? AND created_at>=? GROUP BY day`,
      )
      .bind(workspaceId, since)
      .all<{ day: string; count: number }>();
    const returned = await this.db
      .prepare(
        `SELECT date(returned_at,'+5 hours') AS day,COUNT(*) AS count FROM equipment WHERE workspace_id=? AND returned_at IS NOT NULL AND returned_at>=? GROUP BY day`,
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
      returned: Number(totals?.returned ?? 0),
      thisMonth: Number(totals?.thisMonth ?? 0),
      daily,
      weekReceived: daily.reduce((sum, d) => sum + d.received, 0),
      weekReturned: daily.reduce((sum, d) => sum + d.returned, 0),
    } as Summary;
  }

  async activity(workspaceId: string) {
    const rows = await this.db
      .prepare(logSelect + ' WHERE l.workspace_id=? ORDER BY l.created_at DESC,l.rowid DESC LIMIT 12')
      .bind(workspaceId)
      .all<Row>();
    return rows.results.map(repairLog);
  }

  async workers(workspaceId: string) {
    const rows = await this.db
      .prepare(userSelect + ' WHERE u.workspace_id=? ORDER BY u.created_at')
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
          'UPDATE users SET is_active=?,updated_at=? WHERE workspace_id=? AND id=? RETURNING id',
        )
        .bind(active ? 1 : 0, iso(), userRef.workspaceId, id),
    ];
    if (!active)
      statements.push(this.db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));
    const [updated] = await this.db.batch<{ id: string }>(statements);
    assert(updated.results.length, 404, 'Xodim topilmadi');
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
        .bind(
          input.fullName,
          input.phone,
          input.avatarId,
          iso(),
          userRef.workspaceId,
          userRef.id,
        )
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

  async exportPage(workspaceId: string, cursor: string | null, snapshot: string) {
    const before = cursor ? Number(cursor) : null;
    const rows = await this.db
      .prepare(
        equipmentSelect +
          ' WHERE e.workspace_id=? AND e.created_at<=? AND (? IS NULL OR e.order_no<?) ORDER BY e.order_no DESC LIMIT 251',
      )
      .bind(workspaceId, snapshot, before, before)
      .all<Row>();
    const items = rows.results.slice(0, 250) as unknown as Equipment[];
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
