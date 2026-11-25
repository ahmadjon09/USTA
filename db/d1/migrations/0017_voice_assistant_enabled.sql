-- Workspace-wide Gemini Live intake assistant; existing workspaces remain disabled.
ALTER TABLE workspaces ADD COLUMN voice_assistant_enabled INTEGER NOT NULL DEFAULT 0
  CHECK (voice_assistant_enabled IN (0, 1));
