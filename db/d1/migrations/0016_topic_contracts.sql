-- Contract tracking belongs to the admin feed, not the equipment record.
CREATE TABLE topic_contracts (
  workspace_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  issued_at TEXT,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  CHECK (issued_at IS NOT NULL OR note = ''),
  PRIMARY KEY (workspace_id, equipment_id),
  FOREIGN KEY (workspace_id, equipment_id) REFERENCES equipment (workspace_id, id) ON DELETE CASCADE
) WITHOUT ROWID;
