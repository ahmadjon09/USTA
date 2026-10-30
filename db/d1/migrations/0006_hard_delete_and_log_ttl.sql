-- 0006 - permanent (hard) deletion for equipment/workers and 24-hour TTL purge for repair_logs.
--
-- 1. Keep the creator's display name on equipment so hard-deleting a worker
--    from `users` never loses the name of the staff member who accepted it.
ALTER TABLE equipment ADD COLUMN created_by_name TEXT;
UPDATE equipment
SET created_by_name = (
  SELECT u.full_name FROM users u
  WHERE u.id = equipment.created_by AND u.workspace_id = equipment.workspace_id
)
WHERE created_by_name IS NULL;

-- 2. Allow deleting repair_logs (when hard-deleting equipment or purging logs
--    older than 24 hours) and allow reassigning actor_id when a worker is
--    hard-deleted while keeping audit payload fields immutable.
DROP TRIGGER IF EXISTS repair_logs_no_delete;
DROP TRIGGER IF EXISTS repair_logs_no_update;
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

-- 3. Bump workspace data_version when equipment is hard-deleted so the KV
--    summary cache is invalidated immediately.
DROP TRIGGER IF EXISTS equipment_revision_delete;
CREATE TRIGGER equipment_revision_delete
AFTER DELETE ON equipment
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = OLD.workspace_id;
END;

-- 4. Guard against hard-deleting the last active administrator in a workspace.
DROP TRIGGER IF EXISTS users_last_admin_delete;
CREATE TRIGGER users_last_admin_delete
BEFORE DELETE ON users
WHEN OLD.role = 'admin' AND OLD.is_active = 1
BEGIN
  SELECT RAISE(ABORT, 'LAST_ADMIN')
  WHERE NOT EXISTS (
    SELECT 1 FROM users
    WHERE workspace_id = OLD.workspace_id AND id <> OLD.id AND role = 'admin' AND is_active = 1
  );
END;

-- 5. Clean up any legacy soft-deleted equipment and users that were marked
--    with deleted_at before hard deletion was introduced.
DELETE FROM equipment_images
WHERE EXISTS (
  SELECT 1 FROM equipment e
  WHERE e.workspace_id = equipment_images.workspace_id
    AND e.id = equipment_images.equipment_id
    AND e.deleted_at IS NOT NULL
);
DELETE FROM repair_logs
WHERE EXISTS (
  SELECT 1 FROM equipment e
  WHERE e.workspace_id = repair_logs.workspace_id
    AND e.id = repair_logs.equipment_id
    AND e.deleted_at IS NOT NULL
);
DELETE FROM equipment WHERE deleted_at IS NOT NULL;

UPDATE equipment
SET created_by = (
  SELECT a.id FROM users a
  WHERE a.workspace_id = equipment.workspace_id AND a.deleted_at IS NULL AND a.role = 'admin' AND a.is_active = 1
  ORDER BY a.created_at LIMIT 1
)
WHERE EXISTS (
  SELECT 1 FROM users u
  WHERE u.workspace_id = equipment.workspace_id AND u.id = equipment.created_by AND u.deleted_at IS NOT NULL
);
UPDATE repair_logs
SET actor_id = (
  SELECT a.id FROM users a
  WHERE a.workspace_id = repair_logs.workspace_id AND a.deleted_at IS NULL AND a.role = 'admin' AND a.is_active = 1
  ORDER BY a.created_at LIMIT 1
)
WHERE EXISTS (
  SELECT 1 FROM users u
  WHERE u.workspace_id = repair_logs.workspace_id AND u.id = repair_logs.actor_id AND u.deleted_at IS NOT NULL
);
UPDATE uploads
SET owner_id = (
  SELECT a.id FROM users a
  WHERE a.workspace_id = uploads.workspace_id AND a.deleted_at IS NULL AND a.role = 'admin' AND a.is_active = 1
  ORDER BY a.created_at LIMIT 1
)
WHERE EXISTS (
  SELECT 1 FROM users u
  WHERE u.workspace_id = uploads.workspace_id AND u.id = uploads.owner_id AND u.deleted_at IS NOT NULL
);
DELETE FROM sessions
WHERE EXISTS (
  SELECT 1 FROM users u WHERE u.id = sessions.user_id AND u.deleted_at IS NOT NULL
);
DELETE FROM users WHERE deleted_at IS NOT NULL;
