import 'server-only';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { d1Database, isDemo, runtimeEnv } from './env';
import { checkOrigin, readJson } from './security';
import { analyzeForumMessage, type ForumMedia } from './telegram-forum-ai';
import { forumStore, type ForumRecord } from './telegram-forum-store';

const actor = z.object({
  id: z.number().int().optional(),
  username: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  is_bot: z.boolean().optional(),
});
const mediaFile = z.object({
  file_id: z.string().min(1).max(256),
  file_size: z.number().optional(),
  mime_type: z.string().optional(),
});
const message = z.object({
  message_id: z.number().int().positive(),
  date: z.number().int().nonnegative(),
  chat: z.object({ id: z.number().int(), type: z.string() }),
  message_thread_id: z.number().int().positive().optional(),
  from: actor.optional(),
  sender_chat: z.object({ title: z.string().optional() }).optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z.array(mediaFile).optional(),
  voice: mediaFile.optional(),
  audio: mediaFile.optional(),
  video: mediaFile.optional(),
  video_note: mediaFile.optional(),
  document: mediaFile.optional(),
  forum_topic_created: z.object({ name: z.string() }).optional(),
  forum_topic_edited: z.object({ name: z.string().optional() }).optional(),
  reply_to_message: z
    .object({ forum_topic_created: z.object({ name: z.string() }).optional() })
    .optional(),
});
const update = z.object({ update_id: z.number().int(), message: message.optional() });
type ForumMessage = z.infer<typeof message>;
const tokenPattern = /^\d{1,20}:[A-Za-z0-9_-]{20,128}$/;
const secretPattern = /^[A-Za-z0-9_-]{32,256}$/;

let reportedIssue: string | null = null;

/** Logs the offending variable name once per isolate. Never logs its value:
 * a malformed webhook secret otherwise turns into an unexplained 503. */
function configIssue(reason: string): null {
  if (reportedIssue !== reason) {
    reportedIssue = reason;
    console.warn('[Telegram forum] Webhook is disabled by configuration', { reason });
  }
  return null;
}

function settings() {
  const env = runtimeEnv();
  const token = env.TELEGRAM_FORUM_BOT_TOKEN?.trim() ?? '';
  const secret = env.TELEGRAM_FORUM_WEBHOOK_SECRET?.trim() ?? '';
  const chat = env.TELEGRAM_FORUM_CHAT_ID?.trim() ?? '';
  const workspace = env.TELEGRAM_FORUM_WORKSPACE_ID?.trim() ?? '';
  const reason = isDemo()
    ? 'DEMO_MODE'
    : !tokenPattern.test(token)
      ? 'TELEGRAM_FORUM_BOT_TOKEN'
      : !secretPattern.test(secret)
        ? 'TELEGRAM_FORUM_WEBHOOK_SECRET'
        : !/^-[1-9]\d{0,17}$/.test(chat)
          ? 'TELEGRAM_FORUM_CHAT_ID'
          : !z.uuid().safeParse(workspace).success
            ? 'TELEGRAM_FORUM_WORKSPACE_ID'
            : null;
  if (reason) return configIssue(reason);
  return { token, secret, chat, workspace, apiKey: env.GEMINI_API_KEY?.trim() ?? '' };
}

async function telegram<T>(
  token: string,
  method: string,
  body: object,
  retryOnce = true,
): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // Don't log responses or URL: the latter contains the secret token.
  if (!response.ok) {
    if (response.status === 429) {
      const rate = (await response.json().catch(() => null)) as {
        parameters?: { retry_after?: number };
      } | null;
      const retry = rate?.parameters?.retry_after;
      if (retryOnce && retry && retry <= 4) {
        await new Promise((resolve) => setTimeout(resolve, retry * 1000));
        return telegram<T>(token, method, body, false);
      }
    } else await response.body?.cancel();
    throw new Error('TELEGRAM_SEND_FAILED');
  }
  const result = (await response.json()) as { ok: boolean; result: T };
  if (!result.ok) throw new Error('TELEGRAM_SEND_FAILED');
  return result.result;
}

function mediaOf(m: ForumMessage): {
  kind: ForumRecord['messageType'];
  media: ForumMedia;
  photoId: string | null;
} {
  const photo = m.photo?.at(-1);
  if (photo)
    return {
      kind: 'photo',
      media: { fileId: photo.file_id, mime: 'image/jpeg', size: photo.file_size },
      photoId: photo.file_id,
    };
  for (const [kind, file, mime] of [
    ['voice', m.voice, 'audio/ogg'],
    ['audio', m.audio, m.audio?.mime_type || 'audio/mpeg'],
    ['video', m.video, m.video?.mime_type || 'video/mp4'],
    ['video_note', m.video_note, 'video/mp4'],
  ] as const) {
    if (file)
      return { kind, media: { fileId: file.file_id, mime, size: file.file_size }, photoId: null };
  }
  if (m.document?.mime_type?.startsWith('image/'))
    return {
      kind: 'document',
      media: { fileId: m.document.file_id, mime: m.document.mime_type, size: m.document.file_size },
      photoId: m.document.file_id,
    };
  return { kind: m.document ? 'document' : m.text ? 'text' : 'other', media: null, photoId: null };
}

function safeName(name: string | undefined) {
  return (name ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 120);
}

async function reply(token: string, chat: string, thread: number, original: number, text: string) {
  return telegram<{ message_id: number }>(token, 'sendMessage', {
    chat_id: chat,
    message_thread_id: thread,
    reply_to_message_id: original,
    text,
    link_preview_options: { is_disabled: true },
  });
}

async function isAdmin(token: string, chat: string, userId: number) {
  const member = await telegram<{ status: string }>(token, 'getChatMember', {
    chat_id: chat,
    user_id: userId,
  });
  return member.status === 'administrator' || member.status === 'creator';
}

/** Telegram retries non-2xx webhook responses. DB keys + lease make it safe
 * to redeliver, while a 503 on send failure lets Telegram try the reply again.
 * Set max_connections=1 in setWebhook to serialize deliveries/backpressure. */
export async function handleForumWebhook(request: Request): Promise<Response> {
  const config = settings();
  if (!config) return new Response(null, { status: 503 });
  try {
    checkOrigin(request);
  } catch {
    console.warn('[Telegram forum] Webhook rejected', { reason: 'origin-or-host' });
    return new Response(null, { status: 403 });
  }
  const supplied = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  const a = Buffer.from(supplied),
    b = Buffer.from(config.secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    console.warn('[Telegram forum] Webhook rejected', { reason: 'secret-mismatch' });
    return new Response(null, { status: 403 });
  }
  if (!request.headers.get('content-type')?.includes('application/json'))
    return new Response(null, { status: 415 });
  const db = d1Database();
  if (!db) return new Response(null, { status: 503 });
  let payload: z.infer<typeof update>;
  try {
    payload = update.parse(await readJson(request));
  } catch {
    return new Response(null, { status: 400 });
  }
  const m = payload.message;
  if (!m || m.chat.type !== 'supergroup' || String(m.chat.id) !== config.chat)
    return Response.json({ ok: true });
  const store = forumStore(db);
  const thread = m.message_thread_id ?? (m.forum_topic_created ? m.message_id : undefined);
  if (!thread || thread === 1) return Response.json({ ok: true }); // General / non-forum message
  try {
    const name =
      m.forum_topic_created?.name ??
      m.forum_topic_edited?.name ??
      m.reply_to_message?.forum_topic_created?.name;
    if (name) {
      const district = safeName(name);
      if (district) await store.saveTopic(config.chat, thread, district);
    }
    if (m.forum_topic_created || m.forum_topic_edited) return Response.json({ ok: true });
    if (m.from?.is_bot) return Response.json({ ok: true }); // Never ingest our own replies.
    const registration = m.text?.match(/^\/tuman(?:@[A-Za-z0-9_]+)?\s+(.+)$/u);
    if (registration) {
      // Existing topics predate the bot: Telegram has no list/get-topic-name API.
      if (!m.from?.id || !(await isAdmin(config.token, config.chat, m.from.id)))
        return Response.json({ ok: true });
      const district = safeName(registration[1]);
      if (district) {
        await store.saveTopic(config.chat, thread, district);
        await reply(
          config.token,
          config.chat,
          thread,
          m.message_id,
          `Taylor ✅ Mavzu ro‘yxatdan o‘tdi: ${district}`,
        );
      }
      return Response.json({ ok: true });
    }
    const district = await store.topic(config.chat, thread);
    if (!district) {
      await reply(
        config.token,
        config.chat,
        thread,
        m.message_id,
        '⚠️ Taylor: tuman aniqlanmadi. Admin shu mavzuda /tuman Tuman nomi deb yozsin.',
      );
      return Response.json({ ok: true });
    }
    const { kind, media, photoId } = mediaOf(m);
    const original = (m.text ?? m.caption ?? '').slice(0, 12000);
    let row = await store.enqueue({
      id: crypto.randomUUID(),
      workspaceId: config.workspace,
      chatId: config.chat,
      threadId: thread,
      district,
      messageId: m.message_id,
      senderId: m.from?.id == null ? null : String(m.from.id),
      username: m.from?.username?.slice(0, 120) ?? null,
      senderName:
        safeName([m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ')) ||
        safeName(m.sender_chat?.title) ||
        'Noma’lum',
      messageType: kind,
      originalText: original,
      photoFileId: photoId,
      messageAt: new Date(m.date * 1000).toISOString(),
    });
    if (row.status === 'processing') {
      if (!(await store.claim(row.id))) return new Response(null, { status: 503 });
      try {
        const result = await analyzeForumMessage(config.apiKey, config.token, original, media);
        await store.finish(row.id, 'ready', result.transcript, result.summary);
      } catch (error) {
        // Never log the fetch exception (it may contain a bot-token URL).
        console.warn('[Telegram forum] Analysis needs review', {
          code:
            error instanceof Error && /^[A-Z_]+$/.test(error.message)
              ? error.message
              : 'ANALYSIS_FAILED',
        });
        await store.finish(row.id, 'review', '', 'Avtomatik qayta ishlanmadi, qo‘lda tekshiring');
      }
      row = (await store.getMessage(config.chat, m.message_id))!;
    }
    if (!row.replyMessageId) {
      if (!(await store.claimReply(row.id))) return new Response(null, { status: 503 });
      const link = `${process.env.NODE_ENV === 'production' ? 'https://xolt.uz' : new URL(request.url).origin}/crm/records/${row.id}`;
      const sent = await reply(
        config.token,
        config.chat,
        thread,
        m.message_id,
        row.status === 'ready'
          ? `Taylor ✅ CRM ga joylandi: ${link}`
          : `⚠️ Taylor: avtomatik qayta ishlanmadi, qo‘lda tekshiring: ${link}`,
      );
      await store.saveReply(row.id, sent.message_id);
    }
    return Response.json({ ok: true });
  } catch {
    console.warn('[Telegram forum] Delivery failed');
    return new Response(null, { status: 503 });
  }
}
