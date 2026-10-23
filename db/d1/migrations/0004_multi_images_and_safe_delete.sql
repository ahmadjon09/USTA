-- 0004 — multiple intake/handover photos, safe deletion and current avatars.
--
-- The original photo_id/receipt_id columns stay in place as the primary image.
-- This keeps old API clients, public token-scoped photos and the handover-photo
-- trigger compatible while equipment_images stores the complete ordered set.

CREATE TABLE equipment_images (
  workspace_id TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('equipment', 'receipt')),
  position INTEGER NOT NULL CHECK (position >= 0),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, equipment_id, kind, upload_id),
  UNIQUE (workspace_id, equipment_id, kind, position),
  FOREIGN KEY (workspace_id, equipment_id)
    REFERENCES equipment (workspace_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (workspace_id, upload_id)
    REFERENCES uploads (workspace_id, id) ON DELETE RESTRICT
);
CREATE INDEX equipment_images_equipment_idx
  ON equipment_images (workspace_id, equipment_id, kind, position);

INSERT INTO equipment_images(workspace_id,equipment_id,upload_id,kind,position,created_at)
SELECT workspace_id,id,photo_id,'equipment',0,created_at
FROM equipment WHERE photo_id IS NOT NULL;
INSERT INTO equipment_images(workspace_id,equipment_id,upload_id,kind,position,created_at)
SELECT workspace_id,id,receipt_id,'receipt',0,created_at
FROM equipment WHERE receipt_id IS NOT NULL;

-- Deletion is deliberately soft: orders, uploads and append-only audit history
-- keep their referential integrity, while deleted records disappear everywhere
-- in the application and deleted workers immediately lose their sessions.
ALTER TABLE equipment ADD COLUMN deleted_at TEXT;
ALTER TABLE users ADD COLUMN deleted_at TEXT;
CREATE INDEX equipment_active_created_idx
  ON equipment (workspace_id, deleted_at, created_at DESC);
CREATE INDEX users_active_workspace_idx
  ON users (workspace_id, deleted_at, created_at);
