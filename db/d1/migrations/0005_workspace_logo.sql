-- 0005 - service center logo on workspaces.
--
-- Nullable foreign reference to `uploads(workspace_id, id)` (stored with
-- kind = 'avatar' so the existing uploads CHECK constraint remains satisfied
-- without rebuilding the table).
ALTER TABLE workspaces ADD COLUMN logo_id TEXT;
