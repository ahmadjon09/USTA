import 'server-only';
import { Pool, type PoolClient } from 'pg';
import type { Repository } from './repository';
import { runtimeEnv, isCloudflareRuntime } from './env';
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
const json = <T>(value: unknown): T => JSON.parse(JSON.stringify(value));
const numberSql = `CASE WHEN e.order_no < 1000000 THEN lpad(e.order_no::text,6,'0') ELSE e.order_no::text END`;
const equipmentSelect = `SELECT e.id,e.short_id AS "shortId",e.public_token AS "publicToken",${numberSql} AS "orderNumber",
 e.name,e.serial_number AS "serialNumber",e.owner_name AS "ownerName",e.phone,e.organization_id AS "organizationId",coalesce(o.name,'') AS "organizationName",
 e.issue,e.status,e.kind,e.photo_id AS "photoId",p.url AS "photoUrl",e.receipt_id AS "receiptId",r.url AS "receiptUrl",
 e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.updated_at AS "updatedAt",e.repaired_at AS "repairedAt",e.returned_at AS "returnedAt",e.version,u.full_name AS "createdByName"
 FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id
 LEFT JOIN uploads p ON p.id=e.photo_id AND p.workspace_id=e.workspace_id LEFT JOIN uploads r ON r.id=e.receipt_id AND r.workspace_id=e.workspace_id
 JOIN users u ON u.id=e.created_by AND u.workspace_id=e.workspace_id`;
const userSelect = `SELECT u.id,u.workspace_id AS "workspaceId",u.full_name AS "fullName",u.phone,u.role,u.is_active AS active,u.created_at AS "createdAt",a.url AS "avatarUrl" FROM users u LEFT JOIN uploads a ON a.id=u.avatar_id AND a.workspace_id=u.workspace_id`;
const logSelect = `SELECT l.id,l.equipment_id AS "equipmentId",e.name AS "equipmentName",${numberSql} AS "orderNumber",l.actor_name AS "actorName",l.action,l.from_status AS "fromStatus",l.to_status AS "toStatus",l.created_at AS "createdAt",l.changes FROM repair_logs l JOIN equipment e ON e.id=l.equipment_id AND e.workspace_id=l.workspace_id`;
function like(q: string) {
  return '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
}
class PgRepository implements Repository {
  constructor(private db: PoolClient) {}
  async getWorkspace(id: string) {
    const { rows } = await this.db.query(
      `SELECT id,name,city,require_handover_photo AS "requireHandoverPhoto",data_version::integer AS "dataVersion" FROM workspaces WHERE id=$1`,
      [id],
    );
    assert(rows[0], 404, 'Ish maydoni topilmadi');
    return json<Workspace>(rows[0]);
  }
  async updateWorkspace(id: string, input: Omit<Workspace, 'id' | 'dataVersion'>) {
    await this.db.query(
      'UPDATE workspaces SET name=$2,city=$3,require_handover_photo=$4,data_version=data_version+1 WHERE id=$1',
      [id, input.name, input.city, input.requireHandoverPhoto],
    );
    return this.getWorkspace(id);
  }
  async userByPhone(phone: string) {
    const { rows } = await this.db.query(
      `SELECT q.*,u.password_hash AS "passwordHash" FROM (${userSelect}) q JOIN users u ON u.id=q.id WHERE q.phone=$1`,
      [phone],
    );
    return rows[0] ? json<UserCredential>(rows[0]) : null;
  }
  async getUser(id: string) {
    const { rows } = await this.db.query(userSelect + ' WHERE u.id=$1', [id]);
    return rows[0] ? json<User>(rows[0]) : null;
  }
  async session(id: string) {
    const { rows } = await this.db.query(
      `SELECT s.expires_at AS "expiresAt",row_to_json(q) AS "user" FROM sessions s JOIN (${userSelect}) q ON q.id=s.user_id WHERE s.id=$1 AND s.expires_at>now() AND q.active`,
      [id],
    );
    return rows[0] ? json<{ user: User; expiresAt: string }>(rows[0]) : null;
  }
  async createSession(id: string, userId: string, expiresAt: string) {
    await this.db.query('INSERT INTO sessions(id,user_id,expires_at) VALUES($1,$2,$3)', [
      id,
      userId,
      expiresAt,
    ]);
  }
  async deleteSession(id: string) {
    await this.db.query('DELETE FROM sessions WHERE id=$1', [id]);
  }
  async listEquipment(workspaceId: string, query: ListQuery) {
    const params: unknown[] = [workspaceId];
    let where = ' WHERE e.workspace_id=$1';
    if (query.status) {
      params.push(query.status);
      where += ` AND e.status=$${params.length}`;
    }
    if (query.search) {
      params.push(like(query.search.toLowerCase()));
      where += ` AND (e.search_text LIKE $${params.length} OR o.normalized_name LIKE $${params.length} OR e.order_no::text LIKE $${params.length} OR ${numberSql} LIKE $${params.length})`;
    }
    const { rows: count } = await this.db.query(
      'SELECT count(*)::integer AS total FROM equipment e LEFT JOIN organizations o ON o.id=e.organization_id AND o.workspace_id=e.workspace_id' +
        where,
      params,
    );
    const page = query.page ?? 1,
      pageSize = query.limit ?? 8;
    params.push(pageSize, (page - 1) * pageSize);
    const { rows } = await this.db.query(
      equipmentSelect +
        where +
        ` ORDER BY e.order_no ${query.sort === 'oldest' ? 'ASC' : 'DESC'} LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: json<Equipment[]>(rows), total: count[0].total, page, pageSize };
  }
  async getEquipment(workspaceId: string, id: string) {
    const { rows } = await this.db.query(equipmentSelect + ' WHERE e.workspace_id=$1 AND e.id=$2', [
      workspaceId,
      id,
    ]);
    if (!rows[0]) return null;
    const logs = await this.db.query(
      logSelect + ' WHERE l.workspace_id=$1 AND l.equipment_id=$2 ORDER BY l.created_at DESC',
      [workspaceId, id],
    );
    return { ...json<Equipment>(rows[0]), logs: json<RepairLog[]>(logs.rows) };
  }
  async findByCode(workspaceId: string, code: string) {
    const { rows } = await this.db.query(
      `SELECT id FROM equipment WHERE workspace_id=$1 AND (short_id=$2 OR public_token=$2 OR order_no::text=$2 OR id::text=$2 OR lpad(order_no::text,6,'0')=$2) LIMIT 1`,
      [workspaceId, code],
    );
    return rows[0] ? this.getEquipment(workspaceId, rows[0].id) : null;
  }
  async publicEquipment(token: string) {
    const { rows } = await this.db.query(
      `SELECT e.id,e.workspace_id AS "workspaceId",e.short_id AS "shortId",${numberSql} AS "orderNumber",e.name,e.status,e.breakdown_at AS "breakdownAt",e.created_at AS "createdAt",e.repaired_at AS "repairedAt",e.returned_at AS "returnedAt",w.name AS "workspaceName" FROM equipment e JOIN workspaces w ON w.id=e.workspace_id WHERE e.public_token=$1`,
      [token],
    );
    return rows[0] ? json<PublicEquipment & { id: string; workspaceId: string }>(rows[0]) : null;
  }
  private async transaction<T>(fn: () => Promise<T>, actorId?: string) {
    await this.db.query('BEGIN');
    try {
      if (actorId) await this.db.query("SELECT set_config('app.actor_id',$1,true)", [actorId]);
      const result = await fn();
      await this.db.query('COMMIT');
      return result;
    } catch (e) {
      await this.db.query('ROLLBACK');
      throw e;
    }
  }
  private async organization(workspaceId: string, name: string) {
    if (!name.trim()) return null;
    const { rows } = await this.db.query(
      `INSERT INTO organizations(workspace_id,name) VALUES($1,$2) ON CONFLICT(workspace_id,normalized_name) DO UPDATE SET updated_at=organizations.updated_at RETURNING id`,
      [workspaceId, name.trim()],
    );
    return rows[0].id as string;
  }
  private async validUpload(
    workspaceId: string,
    id: string | null | undefined,
    kind: Upload['kind'],
  ) {
    if (!id) return;
    const { rows } = await this.db.query(
      'SELECT id FROM uploads WHERE workspace_id=$1 AND id=$2 AND kind=$3',
      [workspaceId, id, kind],
    );
    assert(rows[0], 400, 'Rasm topilmadi yoki turi noto‘g‘ri');
  }
  async createEquipment(user: User, input: EquipmentInput) {
    return this.transaction(async () => {
      await this.validUpload(user.workspaceId, input.photoId, 'equipment');
      const orgId = await this.organization(user.workspaceId, input.organizationName);
      const { rows: counter } = await this.db.query(
        'INSERT INTO workspace_counters(workspace_id,last_order) VALUES($1,1) ON CONFLICT(workspace_id) DO UPDATE SET last_order=workspace_counters.last_order+1 RETURNING last_order',
        [user.workspaceId],
      );
      const { rows } = await this.db.query(
        `INSERT INTO equipment(workspace_id,order_no,name,serial_number,owner_name,phone,organization_id,issue,photo_id,breakdown_at,kind,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10::timestamptz,now()),$11,$12) RETURNING id`,
        [
          user.workspaceId,
          counter[0].last_order,
          input.name,
          input.serialNumber,
          input.ownerName,
          input.phone,
          orgId,
          input.issue,
          input.photoId,
          input.breakdownAt ?? null,
          input.kind ?? inferKind(input.name),
          user.id,
        ],
      );
      return (await this.getEquipment(user.workspaceId, rows[0].id))!;
    }, user.id);
  }
  async updateEquipment(user: User, id: string, input: EquipmentUpdate) {
    return this.transaction(async () => {
      const locked = await this.db.query(
        'SELECT id FROM equipment WHERE workspace_id=$1 AND id=$2 FOR UPDATE',
        [user.workspaceId, id],
      );
      assert(locked.rows[0], 404, 'Qurilma topilmadi');
      const e = (await this.getEquipment(user.workspaceId, id))!;
      assert(
        e.version === input.version,
        409,
        'Ma’lumot boshqa xodim tomonidan yangilandi. Qayta oching.',
        'VERSION_CONFLICT',
      );
      const orgId =
        input.organizationName === undefined
          ? e.organizationId
          : await this.organization(user.workspaceId, input.organizationName);
      const photoId = input.photoId === undefined ? e.photoId : input.photoId,
        receiptId = input.receiptId === undefined ? e.receiptId : input.receiptId;
      await this.validUpload(user.workspaceId, photoId, 'equipment');
      await this.validUpload(user.workspaceId, receiptId, 'receipt');
      const status = input.status ?? e.status,
        w = await this.getWorkspace(user.workspaceId);
      assert(
        !(status === 'returned' && w.requireHandoverPhoto && !receiptId),
        400,
        'Topshirish rasmi majburiy',
      );
      const now = new Date().toISOString();
      const repairedAt = status === 'repairing' ? null : (e.repairedAt ?? now),
        returnedAt = status === 'returned' ? (e.returnedAt ?? now) : null;
      await this.db.query(
        `UPDATE equipment SET name=$3,serial_number=$4,owner_name=$5,phone=$6,organization_id=$7,issue=$8,photo_id=$9,receipt_id=$10,status=$11,breakdown_at=$12,repaired_at=$13,returned_at=$14,kind=$15,version=version+1,updated_at=now() WHERE workspace_id=$1 AND id=$2`,
        [
          user.workspaceId,
          id,
          input.name ?? e.name,
          input.serialNumber ?? e.serialNumber,
          input.ownerName ?? e.ownerName,
          input.phone ?? e.phone,
          orgId,
          input.issue ?? e.issue,
          photoId,
          receiptId,
          status,
          input.breakdownAt ?? e.breakdownAt,
          repairedAt,
          returnedAt,
          input.kind ?? (input.name ? inferKind(input.name) : e.kind),
        ],
      );
      return (await this.getEquipment(user.workspaceId, id))!;
    }, user.id);
  }
  async organizations(workspaceId: string, query = '') {
    const { rows } = await this.db.query(
      `SELECT o.id,o.name,count(e.id)::integer AS "equipmentCount" FROM organizations o JOIN equipment e ON e.organization_id=o.id AND e.workspace_id=o.workspace_id WHERE o.workspace_id=$1 AND o.normalized_name LIKE $2 GROUP BY o.id ORDER BY count(e.id) DESC,o.name LIMIT 100`,
      [workspaceId, like(query.toLowerCase())],
    );
    return json<Organization[]>(rows);
  }
  async renameOrganization(workspaceId: string, id: string, name: string) {
    const r = await this.db.query(
      'UPDATE organizations SET name=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',
      [workspaceId, id, name],
    );
    assert(r.rowCount, 404, 'Tashkilot topilmadi');
  }
  async phoneSuggestions(workspaceId: string, query: string) {
    const { rows } = await this.db.query(
      'SELECT DISTINCT phone FROM equipment WHERE workspace_id=$1 AND phone LIKE $2 ORDER BY phone LIMIT 8',
      [workspaceId, like(query.replace(/[^\d+]/g, ''))],
    );
    return rows.map((r) => r.phone as string);
  }
  async summary(workspaceId: string) {
    const { rows } = await this.db.query(
      `SELECT count(*)::integer AS total,count(*) FILTER(WHERE status='repairing')::integer AS repairing,count(*) FILTER(WHERE status='ready')::integer AS ready,count(*) FILTER(WHERE status='returned')::integer AS returned,count(*) FILTER(WHERE created_at >= date_trunc('month',now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')::integer AS "thisMonth" FROM equipment WHERE workspace_id=$1`,
      [workspaceId],
    );
    const daily = await this.db.query(
      `SELECT to_char(day,'YYYY-MM-DD') AS date,
      (SELECT count(*)::integer FROM equipment WHERE workspace_id=$1 AND created_at>=day AT TIME ZONE 'Asia/Tashkent' AND created_at<(day+interval '1 day') AT TIME ZONE 'Asia/Tashkent') AS received,
      (SELECT count(*)::integer FROM equipment WHERE workspace_id=$1 AND returned_at>=day AT TIME ZONE 'Asia/Tashkent' AND returned_at<(day+interval '1 day') AT TIME ZONE 'Asia/Tashkent') AS returned
      FROM generate_series((now() AT TIME ZONE 'Asia/Tashkent')::date-6,(now() AT TIME ZONE 'Asia/Tashkent')::date,interval '1 day') day`,
      [workspaceId],
    );
    return {
      ...rows[0],
      daily: daily.rows,
      weekReceived: daily.rows.reduce((a, r) => a + r.received, 0),
      weekReturned: daily.rows.reduce((a, r) => a + r.returned, 0),
    } as Summary;
  }
  async activity(workspaceId: string) {
    const { rows } = await this.db.query(
      logSelect + ' WHERE l.workspace_id=$1 ORDER BY l.created_at DESC LIMIT 12',
      [workspaceId],
    );
    return json<RepairLog[]>(rows);
  }
  async workers(workspaceId: string) {
    const { rows } = await this.db.query(
      userSelect + ' WHERE u.workspace_id=$1 ORDER BY u.created_at',
      [workspaceId],
    );
    return json<User[]>(rows);
  }
  async createWorker(
    workspaceId: string,
    input: { fullName: string; phone: string; role: 'admin' | 'worker'; passwordHash: string },
  ) {
    const { rows } = await this.db.query(
      'INSERT INTO users(workspace_id,full_name,phone,role,password_hash) VALUES($1,$2,$3,$4,$5) RETURNING id',
      [workspaceId, input.fullName, input.phone, input.role, input.passwordHash],
    );
    return (await this.getUser(rows[0].id))!;
  }
  async updateWorker(user: User, id: string, active: boolean) {
    assert(id !== user.id, 400, 'O‘z hisobingizni o‘chira olmaysiz');
    return this.transaction(async () => {
      const r = await this.db.query(
        'UPDATE users SET is_active=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',
        [user.workspaceId, id, active],
      );
      assert(r.rowCount, 404, 'Xodim topilmadi');
      if (!active) await this.db.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    });
  }
  async updateProfile(
    user: User,
    input: { fullName: string; phone: string; avatarId?: string | null },
  ) {
    await this.validUpload(user.workspaceId, input.avatarId, 'avatar');
    await this.db.query(
      'UPDATE users SET full_name=$3,phone=$4,avatar_id=CASE WHEN $5::boolean THEN $6::uuid ELSE avatar_id END,updated_at=now() WHERE workspace_id=$1 AND id=$2',
      [
        user.workspaceId,
        user.id,
        input.fullName,
        input.phone,
        input.avatarId !== undefined,
        input.avatarId ?? null,
      ],
    );
    return (await this.getUser(user.id))!;
  }
  async saveUpload(upload: Upload) {
    await this.db.query(
      'INSERT INTO uploads(id,workspace_id,owner_id,kind,url,mime,size_bytes) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        upload.id,
        upload.workspaceId,
        upload.ownerId,
        upload.kind,
        upload.url,
        upload.mime,
        upload.size,
      ],
    );
  }
  async getUpload(workspaceId: string, id: string) {
    const { rows } = await this.db.query(
      'SELECT id,workspace_id AS "workspaceId",owner_id AS "ownerId",kind,url,mime,size_bytes AS size FROM uploads WHERE workspace_id=$1 AND id=$2',
      [workspaceId, id],
    );
    return rows[0] ? json<Upload>(rows[0]) : null;
  }
  async exportPage(workspaceId: string, cursor: string | null, snapshot: string) {
    const { rows } = await this.db.query(
      equipmentSelect +
        ' WHERE e.workspace_id=$1 AND e.created_at<=$2 AND ($3::bigint IS NULL OR e.order_no<$3) ORDER BY e.order_no DESC LIMIT 251',
      [workspaceId, snapshot, cursor],
    );
    const items = json<Equipment[]>(rows.slice(0, 250));
    return {
      items,
      nextCursor: rows.length > 250 ? items[items.length - 1].orderNumber : null,
      snapshot,
    };
  }
}
const globals = globalThis as typeof globalThis & { __xoltPool?: Pool };
export async function withPostgresRepository<T>(fn: (repo: Repository) => Promise<T>): Promise<T> {
  const env = runtimeEnv();
  const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  assert(
    connectionString,
    503,
    'PostgreSQL ulanmagan. HYPERDRIVE yoki DATABASE_URL ni sozlang.',
    'DATABASE_NOT_CONFIGURED',
  );
  const edge = !!env.HYPERDRIVE || isCloudflareRuntime();
  const pool = edge
    ? new Pool({
        connectionString,
        max: 2,
        maxUses: 1,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 1000,
      })
    : (globals.__xoltPool ??= new Pool({
        connectionString,
        max: 5,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 30000,
      }));
  const client = await pool.connect();
  try {
    return await fn(new PgRepository(client));
  } finally {
    client.release();
    if (edge) await pool.end();
  }
}
