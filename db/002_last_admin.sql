BEGIN;
-- Serialize changes to a workspace's administrators, preventing two concurrent
-- deactivation requests from leaving a service center without an active admin.
CREATE FUNCTION protect_last_admin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.role='admin' AND OLD.is_active AND (NOT NEW.is_active OR NEW.role<>'admin') THEN
    PERFORM 1 FROM workspaces WHERE id=OLD.workspace_id FOR UPDATE;
    IF NOT EXISTS(SELECT 1 FROM users WHERE workspace_id=OLD.workspace_id AND id<>OLD.id AND role='admin' AND is_active)
      THEN RAISE EXCEPTION 'Cannot deactivate the last active administrator' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_last_admin BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION protect_last_admin();
COMMIT;
