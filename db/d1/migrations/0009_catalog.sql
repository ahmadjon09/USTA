-- 0009 - workspace catalog: manually entered device types and spare parts.
--
-- The six built-in device kinds (phone, laptop, printer, monitor, appliance,
-- other) cover the artwork only. A real workshop repairs much more (EKG, USI,
-- infusion pumps, ...) and uses parts that are not in any preset list, so
-- staff can type their own entries. Those entries live in this workspace-scoped
-- catalog, are returned with the bootstrap payload once and are cached in the
-- app, exactly like organizations.
--
-- `kind` is the discriminator:
--   * 'device' → an extra device type offered on the intake form,
--   * 'part'   → a spare part / accessory offered on the intake form.
--
-- `normalized_name` is produced by the application (alphabet-insensitive, so
-- "ЭКГ" and "EKG" are the same entry). Keeping it as a real column lets the
-- unique index dedupe entries without generated-column support.
--
-- The catalog is additive and never rewrites equipment: `equipment.device_type`
-- stores the label that was selected at intake, so removing a catalog entry
-- later never changes a saved order.
CREATE TABLE catalog_items (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('device', 'part')),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  normalized_name TEXT NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 1 CHECK (usage_count > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, kind, normalized_name)
);
CREATE INDEX catalog_items_workspace_idx
  ON catalog_items (workspace_id, kind, usage_count DESC);

-- Free-form device type chosen at intake. Empty string keeps built-in kinds and
-- every existing row indistinguishable from before the migration.
ALTER TABLE equipment ADD COLUMN device_type TEXT NOT NULL DEFAULT '';
