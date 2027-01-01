-- 0022 - full-access MCP: source attribution, repair entries, stock, audit log.
--
-- Everything here is additive: new nullable columns and new tables only, so a
-- database that has not applied this migration keeps serving the web app (the
-- repository probes for the columns and degrades, exactly like 0020/0021).
--
--   repair_logs.source/client_*  who wrote the entry and from where
--                                ('web' | 'mcp'); legacy rows stay 'web'.
--   equipment.updated_by_*       last editor snapshot (created_by_* already
--                                existed for the intake author).
--   spare_parts.stock_quantity   NULL = stock is not tracked for this part
--   spare_parts.unit_price       (so'm, integer; NULL = no price known).
--                                The table used to be only a suggestion list;
--                                repair entries now consume tracked stock.
--   repair_entries               one row per repair visit: what was fixed,
--                                which parts were used and operator notes.
--                                A returned device that comes back gets a NEW
--                                entry; the old history is never overwritten.
--   audit_log                    workspace-wide, append-only record of every
--                                mutation (who/what/when/old/new/source),
--                                including non-equipment changes such as
--                                workers, settings and spare parts.

ALTER TABLE repair_logs ADD COLUMN source TEXT NOT NULL DEFAULT 'web'
  CHECK (source IN ('web', 'mcp'));
ALTER TABLE repair_logs ADD COLUMN client_id TEXT;
ALTER TABLE repair_logs ADD COLUMN client_name TEXT;

ALTER TABLE equipment ADD COLUMN updated_by_id TEXT;
ALTER TABLE equipment ADD COLUMN updated_by_name TEXT;
ALTER TABLE equipment ADD COLUMN updated_by_phone TEXT;

ALTER TABLE spare_parts ADD COLUMN stock_quantity INTEGER
  CHECK (stock_quantity IS NULL OR stock_quantity >= 0);
ALTER TABLE spare_parts ADD COLUMN unit_price INTEGER
  CHECK (unit_price IS NULL OR unit_price >= 0);

CREATE TABLE repair_entries (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  equipment_id TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  actor_phone TEXT,
  source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'mcp')),
  client_id TEXT,
  client_name TEXT,
  -- Markdown: what was actually fixed during this visit.
  fixed TEXT NOT NULL DEFAULT '' CHECK (length(fixed) <= 2000),
  -- Markdown: free-form notes of this visit.
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  -- JSON array of {"name": "...", "quantity": n, "price": so'm|null}.
  parts TEXT NOT NULL DEFAULT '[]',
  outcome TEXT NOT NULL DEFAULT 'in_progress'
    CHECK (outcome IN ('in_progress', 'repaired', 'unrepaired')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX repair_entries_equipment_idx
  ON repair_entries (workspace_id, equipment_id, created_at DESC);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  actor_role TEXT,
  source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'mcp')),
  client_id TEXT,
  client_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  -- JSON snapshots of the changed fields ("{}" when not applicable).
  before_value TEXT NOT NULL DEFAULT '{}',
  after_value TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX audit_log_workspace_idx ON audit_log (workspace_id, created_at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (workspace_id, entity_type, entity_id, created_at DESC);

PRAGMA foreign_key_check;
