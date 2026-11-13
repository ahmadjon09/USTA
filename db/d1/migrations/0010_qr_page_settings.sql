-- Workspace-level controls for the public QR status page.
ALTER TABLE workspaces ADD COLUMN qr_settings TEXT NOT NULL DEFAULT '{"showPhoto":true,"showTimeline":true,"showAcceptedBy":true,"theme":"clinical"}';
