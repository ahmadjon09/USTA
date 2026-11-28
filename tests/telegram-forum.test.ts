import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database } from '@/lib/server/env';
import { createD1Shim } from './d1-shim';
import { readSchema } from './d1-harness';

let database: D1Database;
const token = '123456:' + 'a'.repeat(25);
const chat = '-1001234567890';
const workspace = '22222222-2222-4222-8222-222222222222';
const config = {
  TELEGRAM_FORUM_BOT_TOKEN: token,
  TELEGRAM_FORUM_CHAT_ID: chat,
  TELEGRAM_FORUM_WEBHOOK_SECRET: 'a'.repeat(48),
  TELEGRAM_FORUM_WORKSPACE_ID: workspace,
  GEMINI_API_KEY: 'test-key',
};
vi.mock('@/lib/server/env', async (original) => ({
  ...(await original<typeof import('@/lib/server/env')>()),
  runtimeEnv: () => config,
  isDemo: () => false,
  d1Database: () => database,
}));
import { handleForumWebhook } from '@/lib/server/telegram-forum';
import { forumStore } from '@/lib/server/telegram-forum-store';

const now = Math.floor(Date.now() / 1000);
function msg(id: number, extra: Record<string, unknown> = {}) {
  return {
    message_id: id,
    date: now,
    chat: { id: Number(chat), type: 'supergroup' },
    message_thread_id: 23,
    from: { id: 45, username: 'worker', first_name: 'Ali' },
    ...extra,
  };
}
function req(message: object, secret = config.TELEGRAM_FORUM_WEBHOOK_SECRET) {
  return new Request('https://xolt.uz/api/telegram/forum', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret },
    body: JSON.stringify({ update_id: 1, message }),
  });
}
const goodAI = {
  candidates: [
    {
      finishReason: 'STOP',
      content: {
        parts: [
          { text: JSON.stringify({ summary: 'Yo‘l buzilgan', transcript: 'Yo‘l ta’mir talab' }) },
        ],
      },
    },
  ],
};
let shim: ReturnType<typeof createD1Shim>;
let calls: { url: string; body: Record<string, unknown> }[];
let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  shim = createD1Shim();
  shim.apply(readSchema());
  shim.raw
    .prepare('INSERT INTO workspaces (id,name,created_at) VALUES (?,?,?)')
    .run(workspace, 'Test', new Date().toISOString());
  database = shim.database;
  calls = [];
  fetchStub = vi.fn(async (url: string, options: RequestInit = {}) => {
    const body = JSON.parse((options.body as string) ?? '{}') as Record<string, unknown>;
    calls.push({ url, body });
    if (url.includes('getChatMember'))
      return Response.json({ ok: true, result: { status: 'administrator' } });
    if (url.includes('getFile'))
      return Response.json({ ok: true, result: { file_path: 'photos/abc.jpg' } });
    if (url.includes('/file/bot')) return new Response(new Uint8Array([1, 2, 3]));
    if (url.includes('generateContent')) return Response.json(goodAI);
    if (url.includes('sendMessage'))
      return Response.json({ ok: true, result: { message_id: 800 } });
    throw new Error('Unexpected network request');
  });
  vi.stubGlobal('fetch', fetchStub);
});
afterEach(() => {
  shim.dispose();
  vi.unstubAllGlobals();
});

describe('Telegram forum intake', () => {
  it('rejects missing/wrong secret before any DB or network access', async () => {
    expect((await handleForumWebhook(req(msg(1), 'wrong'))).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(
      (await handleForumWebhook(req({ ...msg(1), chat: { id: -100987, type: 'supergroup' } })))
        .status,
    ).toBe(200);
    expect(calls).toHaveLength(0);
  });
  it('learns the district from the service message, creates exactly one row and replies in-thread', async () => {
    expect(
      (await handleForumWebhook(req(msg(23, { forum_topic_created: { name: 'Chortoq tumani' } }))))
        .status,
    ).toBe(200);
    const m = msg(30, { text: 'Yo‘l buzilgan' });
    expect((await handleForumWebhook(req(m))).status).toBe(200);
    expect((await handleForumWebhook(req(m))).status).toBe(200);
    const row = await forumStore(database).getMessage(chat, 30);
    expect(row).toMatchObject({
      district: 'Chortoq tumani',
      status: 'ready',
      senderId: '45',
      senderName: 'Ali',
      username: 'worker',
      summary: 'Yo‘l buzilgan',
      replyMessageId: 800,
    });
    const sent = calls.filter((c) => c.url.includes('sendMessage'));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({
      message_thread_id: 23,
      reply_to_message_id: 30,
      text: `Taylor ✅ CRM ga joylandi: https://xolt.uz/crm/records/${row?.id}`,
    });
    expect((await forumStore(database).list(workspace, 'Chortoq tumani')).map((r) => r.id)).toEqual(
      [row?.id],
    );
    expect(await forumStore(database).list('other-workspace', null)).toEqual([]);
  });
  it('updates the cached name on topic edit, without hardcoded districts', async () => {
    await handleForumWebhook(req(msg(23, { forum_topic_created: { name: 'Old' } })));
    await handleForumWebhook(req(msg(44, { forum_topic_edited: { name: 'Kosonsoy tumani' } })));
    expect(await forumStore(database).topic(chat, 23)).toBe('Kosonsoy tumani');
    expect(calls).toHaveLength(0);
  });
  it('requires an admin registration for pre-existing topics, never guesses from message text', async () => {
    await handleForumWebhook(req(msg(1, { text: 'Namangan shahar yo‘lida' })));
    expect(await forumStore(database).getMessage(chat, 1)).toBeNull();
    expect(calls.find((c) => c.url.includes('sendMessage'))?.body.text).toContain('/tuman');
    calls.length = 0;
    await handleForumWebhook(
      req(msg(2, { text: '/tuman Namangan shahar', from: { id: 77, first_name: 'Admin' } })),
    );
    expect(await forumStore(database).topic(chat, 23)).toBe('Namangan shahar');
    expect(calls.some((c) => c.url.includes('getChatMember'))).toBe(true);
    expect(await forumStore(database).getMessage(chat, 2)).toBeNull();
  });
  it('ignores bot messages and General, and rejects district registration by non-admins', async () => {
    await forumStore(database).saveTopic(chat, 23, 'Tuman');
    await handleForumWebhook(req(msg(1, { text: 'Bot reply', from: { id: 1, is_bot: true } })));
    await handleForumWebhook(req(msg(2, { text: 'General', message_thread_id: 1 })));
    const original = fetchStub.getMockImplementation()!;
    fetchStub.mockImplementation(async (url: string, options: RequestInit) =>
      url.includes('getChatMember')
        ? Response.json({ ok: true, result: { status: 'member' } })
        : original(url, options),
    );
    await handleForumWebhook(req(msg(3, { text: '/tuman Soxta tuman' })));
    expect(await forumStore(database).topic(chat, 23)).toBe('Tuman');
    expect(await forumStore(database).getMessage(chat, 1)).toBeNull();
    expect(await forumStore(database).getMessage(chat, 2)).toBeNull();
    expect(await forumStore(database).getMessage(chat, 3)).toBeNull();
  });
  it('queues unsupported media for manual review with its district and a reply', async () => {
    await forumStore(database).saveTopic(chat, 23, 'Tuman');
    expect((await handleForumWebhook(req(msg(7, { sticker: { file_id: 'abc' } })))).status).toBe(
      200,
    );
    expect(await forumStore(database).getMessage(chat, 7)).toMatchObject({
      district: 'Tuman',
      status: 'review',
      messageType: 'other',
      replyMessageId: 800,
    });
    expect(calls.some((c) => c.url.includes('generateContent'))).toBe(false);
  });
  it.each([
    ['photo', { photo: [{ file_id: 'photo1', file_size: 3 }], caption: 'Yo‘l' }, 'image/jpeg'],
    ['voice', { voice: { file_id: 'voice1', file_size: 3 } }, 'audio/ogg'],
    ['audio', { audio: { file_id: 'audio1', mime_type: 'audio/mpeg' } }, 'audio/mpeg'],
    ['video', { video: { file_id: 'video1', mime_type: 'video/mp4' } }, 'video/mp4'],
    ['video_note', { video_note: { file_id: 'video2' } }, 'video/mp4'],
  ])('analyzes %s media through Gemini', async (kind, extra, mime) => {
    await forumStore(database).saveTopic(chat, 23, 'Tuman');
    expect((await handleForumWebhook(req(msg(9, extra)))).status).toBe(200);
    const row = await forumStore(database).getMessage(chat, 9);
    expect(row?.messageType).toBe(kind);
    expect(row?.transcript).toBe('Yo‘l ta’mir talab');
    if (kind === 'photo') expect(row?.photoFileId).toBe('photo1');
    const ai = calls.find((c) => c.url.includes('generateContent'))!;
    expect(JSON.stringify(ai.body)).toContain(mime);
  });
  it('persists a review record and warns in reply when Gemini fails', async () => {
    await forumStore(database).saveTopic(chat, 23, 'Tuman');
    fetchStub.mockImplementationOnce(async () => new Response(null, { status: 429 }));
    // First network request is Gemini for plain text.
    expect((await handleForumWebhook(req(msg(2, { text: 'Muammo' })))).status).toBe(200);
    expect((await forumStore(database).getMessage(chat, 2))?.status).toBe('review');
    expect(calls.find((c) => c.url.includes('sendMessage'))?.body.text).toContain(
      'qo‘lda tekshiring',
    );
  });
  it('retries a failed reply without rerunning AI or duplicating the record', async () => {
    await forumStore(database).saveTopic(chat, 23, 'Tuman');
    const original = fetchStub.getMockImplementation()!;
    let failed = false;
    fetchStub.mockImplementation(async (url: string, options: RequestInit) => {
      if (!failed && url.includes('sendMessage')) {
        failed = true;
        return new Response(null, { status: 503 });
      }
      return original(url, options);
    });
    const m = msg(50, { text: 'Muammo' });
    expect((await handleForumWebhook(req(m))).status).toBe(503);
    expect((await forumStore(database).getMessage(chat, 50))?.replyMessageId).toBeNull();
    // Telegram redelivery after the outgoing-send lease expires.
    shim.raw
      .prepare(
        'UPDATE telegram_crm_records SET processing_until=? WHERE chat_id=? AND message_id=?',
      )
      .run('2000-01-01T00:00:00.000Z', chat, 50);
    expect((await handleForumWebhook(req(m))).status).toBe(200);
    expect(calls.filter((c) => c.url.includes('generateContent'))).toHaveLength(1);
    expect((await forumStore(database).getMessage(chat, 50))?.replyMessageId).toBe(800);
  });
});
