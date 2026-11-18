-- Per-user read receipts for the staff feed. Marking a version read never
-- changes the device revision; a later update makes it unread again.
CREATE TABLE topic_reads (
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  PRIMARY KEY (workspace_id, user_id, equipment_id),
  FOREIGN KEY (workspace_id, user_id) REFERENCES users (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, equipment_id) REFERENCES equipment (workspace_id, id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX topic_reads_equipment_idx ON topic_reads (workspace_id, equipment_id);
CREATE INDEX equipment_topic_thread_idx ON equipment (workspace_id, organization_id, order_no DESC)
  WHERE deleted_at IS NULL;
