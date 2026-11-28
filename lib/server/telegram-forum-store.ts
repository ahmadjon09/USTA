import 'server-only';
import type { D1Database } from './env';

export interface ForumRecord {
  id: string;
  workspaceId: string;
  chatId: string;
  threadId: number;
  district: string;
  messageId: number;
  senderId: string | null;
  username: string | null;
  senderName: string;
  messageType: string;
  originalText: string;
  transcript: string;
  summary: string;
  photoFileId: string | null;
  status: 'processing' | 'ready' | 'review';
  replyMessageId: number | null;
  messageAt: string;
  createdAt: string;
}

const select = `SELECT id, workspace_id AS workspaceId, chat_id AS chatId,
 thread_id AS threadId, district, message_id AS messageId, sender_id AS senderId,
 username, sender_name AS senderName, message_type AS messageType,
 original_text AS originalText, transcript, summary, photo_file_id AS photoFileId,
 status, reply_message_id AS replyMessageId, message_at AS messageAt,
 created_at AS createdAt FROM telegram_crm_records`;

export const forumStore = (db: D1Database) => ({
  async topic(chat: string, thread: number) {
    const row = await db
      .prepare('SELECT district FROM telegram_forum_topics WHERE chat_id=? AND thread_id=?')
      .bind(chat, thread)
      .first<{ district: string }>();
    return row?.district ?? null;
  },
  async saveTopic(chat: string, thread: number, district: string) {
    await db
      .prepare(
        `INSERT INTO telegram_forum_topics (chat_id, thread_id, district, updated_at)
      VALUES (?, ?, ?, ?) ON CONFLICT (chat_id, thread_id) DO UPDATE SET
      district=excluded.district, updated_at=excluded.updated_at`,
      )
      .bind(chat, thread, district, new Date().toISOString())
      .run();
  },
  async getMessage(chat: string, message: number) {
    return db
      .prepare(`${select} WHERE chat_id=? AND message_id=?`)
      .bind(chat, message)
      .first<ForumRecord>();
  },
  async enqueue(
    input: Omit<ForumRecord, 'transcript' | 'summary' | 'status' | 'replyMessageId' | 'createdAt'>,
  ) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO telegram_crm_records
      (id,workspace_id,chat_id,thread_id,district,message_id,sender_id,username,sender_name,
       message_type,original_text,photo_file_id,message_at,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        input.id,
        input.workspaceId,
        input.chatId,
        input.threadId,
        input.district,
        input.messageId,
        input.senderId,
        input.username,
        input.senderName,
        input.messageType,
        input.originalText,
        input.photoFileId,
        input.messageAt,
        new Date().toISOString(),
      )
      .run();
    return (await this.getMessage(input.chatId, input.messageId))!;
  },
  /** Atomic lease: duplicate/retried webhook deliveries cannot start a second AI job. */
  async claim(id: string) {
    const now = new Date();
    const lease = new Date(now.getTime() + 90_000).toISOString();
    const result = await db
      .prepare(
        `UPDATE telegram_crm_records SET processing_until=?
      WHERE id=? AND status='processing' AND (processing_until IS NULL OR processing_until < ?)`,
      )
      .bind(lease, id, now.toISOString())
      .run();
    return result.meta.changes === 1;
  },
  async finish(id: string, status: 'ready' | 'review', transcript: string, summary: string) {
    await db
      .prepare(
        `UPDATE telegram_crm_records SET status=?, transcript=?, summary=?, processing_until=NULL
      WHERE id=? AND status='processing'`,
      )
      .bind(status, transcript, summary, id)
      .run();
  },
  /** Separate lease for the outgoing reply: even concurrent webhook retries send only once. */
  async claimReply(id: string) {
    const now = new Date();
    const lease = new Date(now.getTime() + 30_000).toISOString();
    const result = await db
      .prepare(
        `UPDATE telegram_crm_records SET processing_until=?
      WHERE id=? AND status IN ('ready','review') AND reply_message_id IS NULL
      AND (processing_until IS NULL OR processing_until < ?)`,
      )
      .bind(lease, id, now.toISOString())
      .run();
    return result.meta.changes === 1;
  },
  async saveReply(id: string, reply: number) {
    await db
      .prepare(
        'UPDATE telegram_crm_records SET reply_message_id=?, processing_until=NULL WHERE id=? AND reply_message_id IS NULL',
      )
      .bind(reply, id)
      .run();
  },
  async list(
    workspace: string,
    district: string | null,
    limit = 50,
    before?: { at: string; id: number },
  ) {
    const query = `${select} WHERE workspace_id=?${district ? ' AND district=?' : ''}
      ${before ? ' AND (message_at < ? OR (message_at = ? AND message_id < ?))' : ''}
      ORDER BY message_at DESC, message_id DESC LIMIT ?`;
    return (
      await db
        .prepare(query)
        .bind(
          workspace,
          ...(district ? [district] : []),
          ...(before ? [before.at, before.at, before.id] : []),
          limit,
        )
        .all<ForumRecord>()
    ).results;
  },
  async districts(workspace: string) {
    return (
      await db
        .prepare(
          `SELECT DISTINCT district FROM telegram_crm_records
      WHERE workspace_id=? ORDER BY district`,
        )
        .bind(workspace)
        .all<{ district: string }>()
    ).results.map((row) => row.district);
  },
  async get(workspace: string, id: string) {
    return db
      .prepare(`${select} WHERE workspace_id=? AND id=?`)
      .bind(workspace, id)
      .first<ForumRecord>();
  },
});
