-- xolt - Cloudflare D1 (SQLite) schema.
-- Apply with:  npm run d1:migrate           (remote)
--              npm run d1:migrate:local     (local miniflare database)
--
-- Conventions:
--  * ids are TEXT (UUID v4, generated in the Worker with crypto.randomUUID()).
--  * timestamps are TEXT ISO-8601 UTC ("2026-10-22T06:00:00.000Z"). Lexicographic
--    order equals chronological order, so >= / <= comparisons are valid.
--  * booleans are INTEGER 0/1 (SQLite has no boolean type).
--  * Asia/Tashkent is UTC+5 with no DST, so local days are computed as
--    date(ts, '+5 hours'); no timezone extension is needed.
--  * Audit rows, the workspace data revision, the "last active administrator"
--    guard and the handover-photo rule are enforced by triggers, exactly like
--    the previous PostgreSQL schema, so application bugs cannot bypass them.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  city TEXT NOT NULL DEFAULT 'Toshkent',
  require_handover_photo INTEGER NOT NULL DEFAULT 0 CHECK (require_handover_photo IN (0, 1)),
  data_version INTEGER NOT NULL DEFAULT 1 CHECK (data_version > 0),
  created_at TEXT NOT NULL
);

CREATE TABLE workspace_counters (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces (id) ON DELETE RESTRICT,
  last_order INTEGER NOT NULL DEFAULT 0 CHECK (last_order >= 0)
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  phone TEXT NOT NULL UNIQUE CHECK (phone LIKE '+%' AND length(phone) BETWEEN 8 AND 16),
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'worker' CHECK (role IN ('admin', 'worker')),
  avatar_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, id)
);
CREATE INDEX users_workspace_idx ON users (workspace_id, created_at);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  -- lower(trim(name)) computed by the application; kept as a real column so the
  -- unique index and the LIKE search work without generated-column support.
  normalized_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, normalized_name),
  UNIQUE (workspace_id, id)
);
CREATE INDEX organizations_workspace_idx ON organizations (workspace_id, normalized_name);

CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('equipment', 'receipt', 'avatar')),
  url TEXT NOT NULL CHECK (url LIKE 'https://i.ibb.co/%'),
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id, owner_id) REFERENCES users (workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, id)
);

CREATE TABLE equipment (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  order_no INTEGER NOT NULL CHECK (order_no > 0),
  short_id TEXT NOT NULL UNIQUE,
  -- 192 bits of entropy. Never use order_no or short_id as a public credential.
  public_token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  serial_number TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL CHECK (phone LIKE '+%' AND length(phone) BETWEEN 8 AND 16),
  organization_id TEXT,
  issue TEXT NOT NULL DEFAULT '' CHECK (length(issue) <= 2000),
  kind TEXT NOT NULL DEFAULT 'other'
    CHECK (kind IN ('phone', 'laptop', 'printer', 'monitor', 'appliance', 'other')),
  status TEXT NOT NULL DEFAULT 'repairing'
    CHECK (status IN ('repairing', 'ready', 'returned')),
  photo_id TEXT,
  receipt_id TEXT,
  breakdown_at TEXT NOT NULL,
  repaired_at TEXT,
  returned_at TEXT,
  created_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- lower(name || ' ' || serial_number || ' ' || owner_name || ' ' || phone || ' ' || short_id)
  search_text TEXT NOT NULL,
  FOREIGN KEY (workspace_id, organization_id)
    REFERENCES organizations (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, created_by) REFERENCES users (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, photo_id) REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, receipt_id) REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, order_no),
  UNIQUE (workspace_id, id),
  CHECK (
    (status = 'repairing' AND repaired_at IS NULL AND returned_at IS NULL)
    OR (status = 'ready' AND repaired_at IS NOT NULL AND returned_at IS NULL)
    OR (status = 'returned' AND repaired_at IS NOT NULL AND returned_at IS NOT NULL)
  )
);
CREATE INDEX equipment_recent_idx ON equipment (workspace_id, order_no DESC);
CREATE INDEX equipment_status_idx ON equipment (workspace_id, status, order_no DESC);
CREATE INDEX equipment_org_idx ON equipment (workspace_id, organization_id);
CREATE INDEX equipment_phone_idx ON equipment (workspace_id, phone);
CREATE INDEX equipment_created_idx ON equipment (workspace_id, created_at);
CREATE INDEX equipment_returned_idx ON equipment (workspace_id, returned_at)
  WHERE returned_at IS NOT NULL;

CREATE TABLE repair_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  equipment_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'status_changed', 'updated')),
  from_status TEXT CHECK (from_status IN ('repairing', 'ready', 'returned')),
  to_status TEXT NOT NULL CHECK (to_status IN ('repairing', 'ready', 'returned')),
  changes TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, actor_id) REFERENCES users (workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX repair_logs_equipment_idx
  ON repair_logs (workspace_id, equipment_id, created_at DESC);
CREATE INDEX repair_logs_recent_idx ON repair_logs (workspace_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Guards and side effects (previously PostgreSQL trigger functions)
-- ---------------------------------------------------------------------------

-- Repair history is append-only: no UPDATE, no DELETE, ever.
CREATE TRIGGER repair_logs_no_update
BEFORE UPDATE ON repair_logs
BEGIN
  SELECT RAISE(ABORT, 'REPAIR_HISTORY_APPEND_ONLY');
END;

CREATE TRIGGER repair_logs_no_delete
BEFORE DELETE ON repair_logs
BEGIN
  SELECT RAISE(ABORT, 'REPAIR_HISTORY_APPEND_ONLY');
END;

-- A service center must always keep at least one active administrator.
CREATE TRIGGER users_last_admin
BEFORE UPDATE ON users
WHEN OLD.role = 'admin' AND OLD.is_active = 1 AND (NEW.is_active = 0 OR NEW.role <> 'admin')
BEGIN
  SELECT RAISE(ABORT, 'LAST_ADMIN')
  WHERE NOT EXISTS (
    SELECT 1 FROM users
    WHERE workspace_id = OLD.workspace_id AND id <> OLD.id AND role = 'admin' AND is_active = 1
  );
END;

-- Handover photo rule, enforced in the database as well as the API.
CREATE TRIGGER equipment_handover_photo
BEFORE UPDATE ON equipment
WHEN NEW.status = 'returned' AND NEW.receipt_id IS NULL
  AND (SELECT require_handover_photo FROM workspaces WHERE id = NEW.workspace_id) = 1
BEGIN
  SELECT RAISE(ABORT, 'HANDOVER_PHOTO_REQUIRED');
END;

-- Every equipment/organization write bumps the workspace data revision, which
-- is the cache key for aggregate summary caching in KV.
CREATE TRIGGER equipment_revision_insert
AFTER INSERT ON equipment
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = NEW.workspace_id;
END;

CREATE TRIGGER equipment_revision_update
AFTER UPDATE ON equipment
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = NEW.workspace_id;
END;

CREATE TRIGGER organizations_revision_insert
AFTER INSERT ON organizations
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = NEW.workspace_id;
END;

CREATE TRIGGER organizations_revision_update
AFTER UPDATE ON organizations
WHEN OLD.name <> NEW.name
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = NEW.workspace_id;
END;
