-- Independent Telegram forum intake. Equipment requires a device, phone and staff
-- member; an arbitrary forum post must never be disguised as an equipment order.
CREATE TABLE telegram_forum_topics (
  chat_id TEXT NOT NULL,
  thread_id INTEGER NOT NULL CHECK (thread_id > 0),
  district TEXT NOT NULL CHECK (length(trim(district)) BETWEEN 1 AND 120),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, thread_id)
);

CREATE TABLE telegram_crm_records (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces (id) ON DELETE RESTRICT,
  chat_id TEXT NOT NULL,
  thread_id INTEGER NOT NULL,
  district TEXT NOT NULL CHECK (length(trim(district)) BETWEEN 1 AND 120),
  message_id INTEGER NOT NULL CHECK (message_id > 0),
  sender_id TEXT,
  username TEXT,
  sender_name TEXT NOT NULL,
  message_type TEXT NOT NULL CHECK (message_type IN ('text','photo','voice','audio','video','video_note','document','other')),
  original_text TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  photo_file_id TEXT,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','review')),
  reply_message_id INTEGER,
  message_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  processing_until TEXT,
  UNIQUE (chat_id, message_id)
);
CREATE INDEX telegram_crm_district_idx ON telegram_crm_records (workspace_id, district, message_at DESC);
CREATE INDEX telegram_crm_recent_idx ON telegram_crm_records (workspace_id, message_at DESC);
