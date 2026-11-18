-- Keep the workspace revision in sync when only an organization's district
-- changes. A combined name/district edit still bumps the revision once.
DROP TRIGGER organizations_revision_update;

CREATE TRIGGER organizations_revision_update
AFTER UPDATE OF name, district_id ON organizations
WHEN OLD.name IS NOT NEW.name OR OLD.district_id IS NOT NEW.district_id
BEGIN
  UPDATE workspaces SET data_version = data_version + 1 WHERE id = NEW.workspace_id;
END;
