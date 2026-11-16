-- 0011 - "Tuzatilmadi": a device the workshop could not repair.
--
-- Until now the repair stage had exactly one exit: `ready` (fixed, waiting for
-- the owner). Real workshops also finish a diagnosis with "this cannot be
-- fixed", and the owner still comes to collect the device. `unrepaired` is
-- therefore a fourth status that behaves like `ready` - it closes the repair
-- stage and can move on to `returned` - but it records the opposite outcome.
--
-- `unrepaired_at` keeps the moment of that decision. It is a real column, not a
-- repair_logs lookup, because the audit trail is purged after 24 hours while the
-- device can sit on the shelf for a week: the details drawer, the history
-- timeline, the customer QR page and the Excel report must still show the date.
-- `repaired_at` stays NULL for such a device, so "Tuzatilgan sana" never lies.
--
-- SQLite cannot edit a CHECK constraint in place, so the two tables that carry
-- one (`equipment`, `repair_logs`) are rebuilt with the documented procedure:
-- rename, create the new shape, copy, drop the old copy, recreate indexes and
-- triggers. `PRAGMA foreign_keys=OFF` is not available on D1 - every migration
-- runs inside an implicit transaction - so the order below is chosen to keep
-- foreign keys satisfiable at every single step instead:
--
--   1. `equipment` is renamed away. ALTER TABLE RENAME rewrites the child
--      references in `repair_logs` and `equipment_images` to the temporary name
--      (that is what modern SQLite does; `PRAGMA legacy_alter_table` is not
--      reliable here), so those children are rebuilt as well and their foreign
--      keys are written against the new `equipment` table again.
--   2. Only when no table points at `equipment_old` any more is it dropped, so
--      the implicit DELETE behind DROP TABLE can never violate a constraint.
--
-- `PRAGMA defer_foreign_keys` stays as a safety net for the intermediate
-- statements; D1 documents it exactly for migrations like this one. Nothing is
-- destructive: every column, every row and the rowid order of the append-only
-- history are copied, and the new constraints are a superset of the old ones, so
-- existing rows remain valid.
PRAGMA defer_foreign_keys = ON;

-- -------------------------------------------------------------------------
-- 1. equipment: rebuild with the new status constraint
-- -------------------------------------------------------------------------
ALTER TABLE equipment RENAME TO equipment_old;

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
    CHECK (status IN ('repairing', 'ready', 'unrepaired', 'returned')),
  photo_id TEXT,
  receipt_id TEXT,
  breakdown_at TEXT NOT NULL,
  repaired_at TEXT,
  -- Set when the technician marks the device "Tuzatilmadi"; mutually exclusive
  -- with repaired_at until the device is handed back to its owner.
  unrepaired_at TEXT,
  returned_at TEXT,
  created_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- lower(name || ' ' || serial_number || ' ' || owner_name || ' ' || phone || ' ' || short_id)
  search_text TEXT NOT NULL,
  deleted_at TEXT,
  created_by_name TEXT,
  repair_note TEXT NOT NULL DEFAULT '',
  accessories TEXT NOT NULL DEFAULT '[]',
  FOREIGN KEY (workspace_id, organization_id)
    REFERENCES organizations (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, created_by) REFERENCES users (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, photo_id) REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, receipt_id) REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT,
  UNIQUE (workspace_id, order_no),
  UNIQUE (workspace_id, id),
  -- One date column per stage: the repair stage closes with exactly one of
  -- repaired_at / unrepaired_at, and handing the device over closes it too.
  CHECK (
    (status = 'repairing' AND repaired_at IS NULL AND unrepaired_at IS NULL AND returned_at IS NULL)
    OR (status = 'ready' AND repaired_at IS NOT NULL AND unrepaired_at IS NULL AND returned_at IS NULL)
    OR (status = 'unrepaired' AND repaired_at IS NULL AND unrepaired_at IS NOT NULL AND returned_at IS NULL)
    OR (
      status = 'returned'
      AND returned_at IS NOT NULL
      AND (repaired_at IS NOT NULL OR unrepaired_at IS NOT NULL)
    )
  )
);

INSERT INTO equipment (
  id, workspace_id, order_no, short_id, public_token, name, serial_number, owner_name, phone,
  organization_id, issue, kind, status, photo_id, receipt_id, breakdown_at, repaired_at,
  returned_at, created_by, version, created_at, updated_at, search_text, deleted_at,
  created_by_name, repair_note, accessories
)
SELECT
  id, workspace_id, order_no, short_id, public_token, name, serial_number, owner_name, phone,
  organization_id, issue, kind, status, photo_id, receipt_id, breakdown_at, repaired_at,
  returned_at, created_by, version, created_at, updated_at, search_text, deleted_at,
  created_by_name, repair_note, accessories
FROM equipment_old;

-- -------------------------------------------------------------------------
-- 2. repair_logs: the new status is a legal log value too
-- -------------------------------------------------------------------------
ALTER TABLE repair_logs RENAME TO repair_logs_old;

CREATE TABLE repair_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  equipment_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'status_changed', 'updated')),
  from_status TEXT CHECK (from_status IN ('repairing', 'ready', 'unrepaired', 'returned')),
  to_status TEXT NOT NULL CHECK (to_status IN ('repairing', 'ready', 'unrepaired', 'returned')),
  changes TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, actor_id) REFERENCES users (workspace_id, id) ON DELETE RESTRICT
);

-- rowid is copied explicitly: the activity feed orders same-second entries by
-- `created_at DESC, rowid DESC`, so the rebuild must not reshuffle history.
INSERT INTO repair_logs (
  rowid, id, workspace_id, equipment_id, actor_id, actor_name, action, from_status, to_status,
  changes, created_at
)
SELECT
  rowid, id, workspace_id, equipment_id, actor_id, actor_name, action, from_status, to_status,
  changes, created_at
FROM repair_logs_old;

DROP TABLE repair_logs_old;

CREATE INDEX repair_logs_equipment_idx
  ON repair_logs (workspace_id, equipment_id, created_at DESC);
CREATE INDEX repair_logs_recent_idx ON repair_logs (workspace_id, created_at DESC);

-- Repair history stays immutable in every field that describes what happened
-- (see 0006: only actor_id may be reassigned when a worker is hard-deleted).
CREATE TRIGGER repair_logs_no_update
BEFORE UPDATE ON repair_logs
WHEN OLD.action <> NEW.action
  OR coalesce(OLD.from_status, '') <> coalesce(NEW.from_status, '')
  OR OLD.to_status <> NEW.to_status
  OR OLD.changes <> NEW.changes
  OR OLD.created_at <> NEW.created_at
  OR OLD.actor_name <> NEW.actor_name
  OR OLD.equipment_id <> NEW.equipment_id
  OR OLD.workspace_id <> NEW.workspace_id
BEGIN
  SELECT RAISE(ABORT, 'REPAIR_HISTORY_APPEND_ONLY');
END;

-- -------------------------------------------------------------------------
-- 3. equipment_images: same shape, only the foreign key points at the rebuilt
--    equipment table again
-- -------------------------------------------------------------------------
ALTER TABLE equipment_images RENAME TO equipment_images_old;

CREATE TABLE equipment_images (
  workspace_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('equipment', 'receipt')),
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, equipment_id, kind, upload_id),
  UNIQUE (workspace_id, equipment_id, kind, position),
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, upload_id)
    REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT
);

INSERT INTO equipment_images (
  rowid, workspace_id, equipment_id, upload_id, kind, position, created_at
)
SELECT rowid, workspace_id, equipment_id, upload_id, kind, position, created_at
FROM equipment_images_old;

DROP TABLE equipment_images_old;

CREATE INDEX equipment_images_equipment_idx
  ON equipment_images (workspace_id, equipment_id, kind, position);

-- -------------------------------------------------------------------------
-- 4. nothing references the old copy any more: drop it, then restore the
--    indexes and triggers that moved away with the rename
-- -------------------------------------------------------------------------
DROP TABLE equipment_old;

CREATE INDEX equipment_recent_idx ON equipment (workspace_id, order_no DESC);
CREATE INDEX equipment_status_idx ON equipment (workspace_id, status, order_no DESC);
CREATE INDEX equipment_org_idx ON equipment (workspace_id, organization_id);
CREATE INDEX equipment_phone_idx ON equipment (workspace_id, phone);
CREATE INDEX equipment_created_idx ON equipment (workspace_id, created_at);
CREATE INDEX equipment_returned_idx ON equipment (workspace_id, returned_at)
  WHERE returned_at IS NOT NULL;
CREATE INDEX equipment_active_created_idx
  ON equipment (workspace_id, deleted_at, created_at DESC);

-- Handover photo rule, enforced in the database as well as in the API. It
-- applies to a device that could not be repaired exactly as it does to a fixed
-- one: the owner collects it either way.
CREATE TRIGGER equipment_handover_photo
BEFORE UPDATE ON equipment
WHEN NEW.status = 'returned' AND NEW.receipt_id IS NULL
  AND (SELECT require_handover_photo FROM workspaces WHERE id = NEW.workspace_id) = 1
BEGIN
  SELECT RAISE(ABORT, 'HANDOVER_PHOTO_REQUIRED');
END;

-- Every equipment write bumps the workspace data revision, the cache key for
-- aggregate summary caching in KV.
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

CREATE TRIGGER equipment_revision_delete
AFTER DELETE ON equipment
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = OLD.workspace_id;
END;

-- The summary payload gained a field (`unrepaired`); bumping the revision drops
-- the cached KV aggregate of every workspace on the next request.
UPDATE workspaces SET data_version = data_version + 1;

PRAGMA foreign_key_check;
