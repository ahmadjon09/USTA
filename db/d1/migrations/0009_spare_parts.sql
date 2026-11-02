-- 0009 - spare parts typed by the workshop.
--
-- The intake form ships a built-in suggestion table (`lib/accessories.ts`): a
-- device named "EKG" already offers "220V kabel" and "EKG kabeli". This table
-- holds the other half - the parts staff typed themselves. They are suggested
-- next to the built-in ones, are delivered with the bootstrap payload once and
-- are cached in the app, exactly like organizations.
--
-- `normalized_name` is produced by the application (alphabet-insensitive, so
-- "ЭКГ кабели" and "EKG kabeli" are the same row). Keeping it as a real column
-- lets the unique index dedupe entries without generated-column support.
--
-- The list is only a suggestion source: deleting a row never touches a saved
-- order, because `equipment.accessories` stores its own copy of the names.
CREATE TABLE spare_parts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  normalized_name TEXT NOT NULL,
  usage_count INTEGER NOT NULL DEFAULT 1 CHECK (usage_count > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (workspace_id, normalized_name)
);

CREATE INDEX spare_parts_workspace_idx ON spare_parts (workspace_id, usage_count DESC);
