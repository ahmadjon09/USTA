-- 0020 - isolated AI/MCP suggestion fields on equipment.
--
-- The Remote MCP server (ChatGPT connector, see docs/MCP-SERVER.md) may write
-- ONLY the columns added here. The real record - name, issue, serial, owner,
-- photos, status - is never written by a tool: the write path is a dedicated
-- UPDATE that lists these five columns and nothing else, and an administrator
-- merges a draft into the real fields from the app (approve) or discards it
-- (reject). That keeps AI output reviewable and reversible.
--
--   model_ai        model/name the model recognised on the photo (draft)
--   description_ai  description the model wrote (draft)
--   ai_updated_at   when the last MCP write happened (ISO-8601 UTC)
--   ai_source       which client wrote it, e.g. 'chatgpt-mcp'
--   ai_status       none | draft | approved | rejected (admin decision)
--
-- Length limits and the status enum are enforced by the database as well as by
-- zod in the Worker, so a bug in one layer cannot store an unbounded row or an
-- unknown state.

ALTER TABLE equipment ADD COLUMN model_ai TEXT
  CHECK (model_ai IS NULL OR length(model_ai) BETWEEN 2 AND 120);
ALTER TABLE equipment ADD COLUMN description_ai TEXT
  CHECK (description_ai IS NULL OR length(description_ai) <= 2000);
ALTER TABLE equipment ADD COLUMN ai_updated_at TEXT;
ALTER TABLE equipment ADD COLUMN ai_source TEXT
  CHECK (ai_source IS NULL OR length(ai_source) BETWEEN 1 AND 40);
ALTER TABLE equipment ADD COLUMN ai_status TEXT NOT NULL DEFAULT 'none'
  CHECK (ai_status IN ('none', 'draft', 'approved', 'rejected'));

-- "Which devices still need AI data?" is the list the connector opens with.
CREATE INDEX equipment_ai_status_idx
  ON equipment (workspace_id, ai_status, ai_updated_at DESC);

PRAGMA foreign_key_check;
