-- 0019 - equipment archive, separate from deletion.
--
-- Archiving only sets a timestamp. The row, its QR token, images and repair
-- history remain intact so public token-scoped status and photo URLs keep
-- working. Operational reads explicitly filter archived rows; public reads do
-- not. Unlike deleted_at, archived_at never causes a hard delete.
ALTER TABLE equipment ADD COLUMN archived_at TEXT;
CREATE INDEX equipment_archive_idx
  ON equipment (workspace_id, archived_at, created_at DESC);
CREATE INDEX equipment_active_archive_idx
  ON equipment (workspace_id, deleted_at, archived_at, created_at DESC);

PRAGMA foreign_key_check;
