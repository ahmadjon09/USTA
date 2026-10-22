BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  city varchar(80) NOT NULL DEFAULT 'Toshkent',
  require_handover_photo boolean NOT NULL DEFAULT false,
  data_version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_counters (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE RESTRICT,
  last_order bigint NOT NULL DEFAULT 0 CHECK (last_order >= 0)
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  full_name varchar(120) NOT NULL,
  phone varchar(16) NOT NULL UNIQUE CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'worker' CHECK (role IN ('admin','worker')),
  avatar_id uuid,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,id)
);
CREATE INDEX users_workspace_idx ON users(workspace_id,created_at);
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
  normalized_name text GENERATED ALWAYS AS (lower(btrim(name))) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id,normalized_name),
  UNIQUE(workspace_id,id)
);
CREATE INDEX organizations_name_trgm ON organizations USING gin(normalized_name gin_trgm_ops);

CREATE TABLE uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('equipment','receipt','avatar')),
  url text NOT NULL CHECK (url LIKE 'https://i.ibb.co/%'),
  mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png','image/webp')),
  size_bytes integer NOT NULL CHECK(size_bytes > 0 AND size_bytes <= 5242880),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,owner_id) REFERENCES users(workspace_id,id) ON DELETE RESTRICT,
  UNIQUE(workspace_id,id)
);
ALTER TABLE users ADD CONSTRAINT users_avatar_workspace_fk
  FOREIGN KEY(workspace_id,avatar_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT;

CREATE TABLE equipment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  order_no bigint NOT NULL CHECK(order_no > 0),
  short_id varchar(10) NOT NULL UNIQUE DEFAULT upper(encode(gen_random_bytes(5),'hex')),
  -- 192 bits of entropy. Never use order_no or short_id as a public access credential.
  public_token varchar(32) NOT NULL UNIQUE DEFAULT rtrim(translate(encode(gen_random_bytes(24),'base64'),'+/','-_'),'='),
  name varchar(160) NOT NULL,
  serial_number varchar(120) NOT NULL,
  owner_name varchar(120) NOT NULL,
  phone varchar(16) NOT NULL CHECK(phone ~ '^\+[1-9][0-9]{7,14}$'),
  organization_id uuid,
  issue text NOT NULL DEFAULT '' CHECK(length(issue)<=2000),
  kind text NOT NULL DEFAULT 'other' CHECK(kind IN ('phone','laptop','printer','monitor','appliance','other')),
  status text NOT NULL DEFAULT 'repairing' CHECK(status IN ('repairing','ready','returned')),
  photo_id uuid,
  receipt_id uuid,
  breakdown_at timestamptz NOT NULL DEFAULT now(),
  repaired_at timestamptz,
  returned_at timestamptz,
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_text text GENERATED ALWAYS AS (lower(name||' '||serial_number||' '||owner_name||' '||phone||' '||short_id)) STORED,
  FOREIGN KEY(workspace_id,organization_id) REFERENCES organizations(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,created_by) REFERENCES users(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,photo_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,receipt_id) REFERENCES uploads(workspace_id,id) ON DELETE RESTRICT,
  UNIQUE(workspace_id,order_no),
  UNIQUE(workspace_id,id),
  CHECK((status='repairing' AND repaired_at IS NULL AND returned_at IS NULL)
     OR (status='ready' AND repaired_at IS NOT NULL AND returned_at IS NULL)
     OR (status='returned' AND repaired_at IS NOT NULL AND returned_at IS NOT NULL))
);
CREATE INDEX equipment_recent_idx ON equipment(workspace_id,order_no DESC);
CREATE INDEX equipment_status_idx ON equipment(workspace_id,status,order_no DESC);
CREATE INDEX equipment_org_idx ON equipment(workspace_id,organization_id);
CREATE INDEX equipment_phone_idx ON equipment(workspace_id,phone);
CREATE INDEX equipment_created_idx ON equipment(workspace_id,created_at);
CREATE INDEX equipment_returned_idx ON equipment(workspace_id,returned_at) WHERE returned_at IS NOT NULL;
CREATE INDEX equipment_search_trgm ON equipment USING gin(search_text gin_trgm_ops);

CREATE TABLE repair_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE RESTRICT,
  equipment_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_name varchar(120) NOT NULL,
  action text NOT NULL CHECK(action IN ('created','status_changed','updated')),
  from_status text CHECK(from_status IN ('repairing','ready','returned')),
  to_status text NOT NULL CHECK(to_status IN ('repairing','ready','returned')),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,equipment_id) REFERENCES equipment(workspace_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(workspace_id,actor_id) REFERENCES users(workspace_id,id) ON DELETE RESTRICT
);
CREATE INDEX repair_logs_equipment_idx ON repair_logs(workspace_id,equipment_id,created_at DESC);
CREATE INDEX repair_logs_recent_idx ON repair_logs(workspace_id,created_at DESC);

CREATE FUNCTION protect_repair_logs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Repair history is append-only'; END $$;
CREATE TRIGGER repair_logs_append_only BEFORE UPDATE OR DELETE ON repair_logs
  FOR EACH ROW EXECUTE FUNCTION protect_repair_logs();

CREATE FUNCTION audit_equipment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor uuid; actor_label text; delta jsonb; previous_status text;
BEGIN
  actor := nullif(current_setting('app.actor_id',true),'')::uuid;
  IF actor IS NULL THEN RAISE EXCEPTION 'Equipment writes require app.actor_id'; END IF;
  SELECT full_name INTO actor_label FROM users WHERE id=actor AND workspace_id=NEW.workspace_id AND is_active;
  IF actor_label IS NULL THEN RAISE EXCEPTION 'Invalid equipment actor'; END IF;
  IF NEW.status='returned' AND NEW.receipt_id IS NULL AND
    (SELECT require_handover_photo FROM workspaces WHERE id=NEW.workspace_id)
    THEN RAISE EXCEPTION 'Handover photo required'; END IF;
  IF TG_OP='INSERT' THEN
    delta := jsonb_build_object('after',to_jsonb(NEW)-'search_text'); previous_status := NULL;
  ELSE
    delta := jsonb_build_object('before',to_jsonb(OLD)-'search_text','after',to_jsonb(NEW)-'search_text'); previous_status := OLD.status;
  END IF;
  INSERT INTO repair_logs(workspace_id,equipment_id,actor_id,actor_name,action,from_status,to_status,changes)
  VALUES(NEW.workspace_id,NEW.id,actor,actor_label,
    CASE WHEN TG_OP='INSERT' THEN 'created' WHEN previous_status IS DISTINCT FROM NEW.status THEN 'status_changed' ELSE 'updated' END,
    previous_status,NEW.status,delta);
  RETURN NEW;
END $$;
CREATE TRIGGER equipment_audit AFTER INSERT OR UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION audit_equipment();

CREATE FUNCTION bump_workspace_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN UPDATE workspaces SET data_version=data_version+1 WHERE id=NEW.workspace_id; RETURN NEW; END $$;
CREATE TRIGGER equipment_revision AFTER INSERT OR UPDATE ON equipment FOR EACH ROW EXECUTE FUNCTION bump_workspace_version();
CREATE TRIGGER organizations_revision AFTER INSERT OR UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION bump_workspace_version();

-- Run once using your DBA account, after creating a non-owner LOGIN role xolt_app:
-- GRANT CONNECT ON DATABASE xolt TO xolt_app;
-- GRANT USAGE ON SCHEMA public TO xolt_app;
-- GRANT SELECT ON ALL TABLES IN SCHEMA public TO xolt_app;
-- GRANT INSERT, UPDATE ON workspaces,workspace_counters,users,organizations,equipment TO xolt_app;
-- GRANT INSERT ON repair_logs,uploads TO xolt_app;
-- GRANT INSERT, DELETE ON sessions TO xolt_app;
-- No DELETE on equipment/users; no UPDATE or DELETE on repair_logs.
-- Schedule DELETE FROM sessions WHERE expires_at < now() as a privileged maintenance job.
COMMIT;
