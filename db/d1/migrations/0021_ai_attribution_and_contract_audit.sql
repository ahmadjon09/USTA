-- 0021 - accountable AI suggestions and correctable contract metadata.
--
-- The equipment columns are a denormalised snapshot for fast list/detail
-- rendering. equipment_ai_actions is the durable, append-only history: a draft,
-- approval and rejection never overwrite one another. Actor names are snapshots
-- so deleting or renaming a user does not erase who performed an action.

ALTER TABLE equipment ADD COLUMN ai_actor_id TEXT;
ALTER TABLE equipment ADD COLUMN ai_actor_name TEXT;
ALTER TABLE equipment ADD COLUMN ai_actor_phone TEXT;
ALTER TABLE equipment ADD COLUMN ai_client_id TEXT;
ALTER TABLE equipment ADD COLUMN ai_client_name TEXT;
ALTER TABLE equipment ADD COLUMN ai_reviewer_id TEXT;
ALTER TABLE equipment ADD COLUMN ai_reviewer_name TEXT;
ALTER TABLE equipment ADD COLUMN ai_reviewer_phone TEXT;

CREATE TABLE equipment_ai_actions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('draft', 'approved', 'rejected')),
  actor_id TEXT,
  actor_name TEXT,
  actor_phone TEXT,
  client_id TEXT,
  client_name TEXT,
  source TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 40),
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX equipment_ai_actions_equipment_idx
  ON equipment_ai_actions (workspace_id, equipment_id, created_at DESC);

-- Contract corrections remain feed-only. Keep the original issuer and the last
-- editor as snapshots; the API still generates issued_at on the server.
ALTER TABLE topic_contracts ADD COLUMN issued_by_id TEXT;
ALTER TABLE topic_contracts ADD COLUMN issued_by_name TEXT;
ALTER TABLE topic_contracts ADD COLUMN issued_by_phone TEXT;
ALTER TABLE topic_contracts ADD COLUMN updated_by_id TEXT;
ALTER TABLE topic_contracts ADD COLUMN updated_by_name TEXT;
ALTER TABLE topic_contracts ADD COLUMN updated_at TEXT;

CREATE INDEX topic_contracts_issued_idx
  ON topic_contracts (workspace_id, issued_at DESC);

PRAGMA foreign_key_check;
