import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { Equipment, EquipmentStatus, User } from '@/lib/types';
import { isDemo, runtimeEnv } from './env';

const SEND_TIMEOUT_MS = 5_000;
const CHANNEL = /^(?:-100\d{4,16}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;
const BOT_TOKEN = /^\d{1,20}:[A-Za-z0-9_-]{20,128}$/;
const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
type IntakeNotice = Pick<Equipment, 'name' | 'orderNumber'>;

function scopedBot(workspaceId: string) {
  if (isDemo()) return null;
  const env = runtimeEnv();
  // A deployment's Telegram destinations are explicitly bound to one workspace.
  // No request can supply a token or destination.
  if (!workspaceId || clean(env.TELEGRAM_WORKSPACE_ID) !== workspaceId) return null;
  const token = clean(env.TELEGRAM_BOT_TOKEN);
  return BOT_TOKEN.test(token) ? { token, env } : null;
}

function telegramSettings(workspaceId: string) {
  const bot = scopedBot(workspaceId);
  if (!bot) return null;
  const chatId = clean(bot.env.TELEGRAM_CHAT_ID);
  return CHANNEL.test(chatId) ? { token: bot.token, chatId } : null;
}

const HEADING = '📥 Yangi apparat qabul qilindi';
const FOOTER = 'USTAXONA · Qabul bildirishnomasi';

function richNotice(order: string, deviceName: string) {
  // Native Rich Message blocks (Bot API 10.2+), not parsed HTML/Markdown.
  // A device name stays literal even if it contains markup or mentions.
  return {
    rich_message: {
      skip_entity_detection: true,
      blocks: [
        { type: 'heading', size: 2, text: HEADING },
        {
          type: 'paragraph',
          text: [
            { type: 'bold', text: 'Buyurtma: ' },
            { type: 'code', text: order },
          ],
        },
        { type: 'divider' },
        {
          type: 'blockquote',
          blocks: [
            { type: 'paragraph', text: { type: 'bold', text: '🔧 Apparat' } },
            { type: 'paragraph', text: deviceName },
          ],
        },
        { type: 'footer', text: FOOTER },
      ],
    },
  };
}

function classicNotice(order: string, deviceName: string) {
  const prefix = `${HEADING}\n\nBuyurtma: `;
  const content = `${prefix}${order}\n🔧 Apparat: ${deviceName}\n\n`;
  // Telegram entity positions are UTF-16 units (the same as JS string.length).
  return {
    text: content + FOOTER,
    entities: [
      { type: 'bold', offset: 0, length: HEADING.length },
      { type: 'code', offset: prefix.length, length: order.length },
      { type: 'italic', offset: content.length, length: FOOTER.length },
    ],
    link_preview_options: { is_disabled: true },
  };
}

function postTelegram(
  { token, chatId }: { token: string; chatId: string },
  method: 'sendRichMessage' | 'sendMessage',
  message: object,
  signal: AbortSignal,
) {
  return fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    // Workerd supports `manual`, not `error`. Don't follow a redirect with
    // a secret-bearing URL.
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({ ...message, chat_id: chatId }),
  });
}

async function richMethodUnavailable(response: Response) {
  if (response.status !== 404) return false;
  const result = (await response.json().catch(() => null)) as {
    ok?: boolean;
    error_code?: number;
    description?: string;
  } | null;
  return (
    result?.ok === false &&
    result.error_code === 404 &&
    result.description === 'Not Found: method not found'
  );
}

async function sendIntakeNotice(
  settings: { token: string; chatId: string },
  { name, orderNumber }: IntakeNotice,
) {
  try {
    const deviceName = name.replace(/\s+/gu, ' ').trim();
    const order = `#${orderNumber}`;
    const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
    let response = await postTelegram(
      settings,
      'sendRichMessage',
      richNotice(order, deviceName),
      signal,
    );
    // Downgrade only after a definitive method-not-found response. In
    // particular, a timeout or a 5xx may conceal an already-delivered post.
    if ((await richMethodUnavailable(response)) && !signal.aborted) {
      response = await postTelegram(
        settings,
        'sendMessage',
        classicNotice(order, deviceName),
        signal,
      );
    }
    if (!response.ok) {
      console.warn('[Telegram] Intake notification rejected', { status: response.status });
      if (!response.bodyUsed) await response.body?.cancel();
      return;
    }
    const result = (await response.json()) as { ok?: boolean } | null;
    if (result?.ok !== true) console.warn('[Telegram] Intake notification was not accepted');
  } catch {
    // Fetch errors may include the secret-bearing URL. Do not log them or the
    // Telegram response body (which may include channel/message information).
    console.warn('[Telegram] Intake notification could not be sent');
  }
}

/** Called only after a device is committed. An outgoing notification is not
 * part of the intake transaction and must never turn an accepted intake into
 * a failed save. Telegram sends are not idempotent; don't retry failures. */
export function notifyTelegramOfIntake(workspaceId: string, notice: IntakeNotice) {
  const settings = telegramSettings(workspaceId);
  if (!settings) return;
  try {
    getCloudflareContext().ctx.waitUntil(sendIntakeNotice(settings, notice));
  } catch {
    console.warn('[Telegram] Intake notification could not be scheduled');
  }
}

export type TopicAuditAction =
  | { action: 'viewed'; orderNumber: string }
  | {
      action: 'updated';
      orderNumber: string;
      status?: EquipmentStatus;
      hasRepairNote: boolean;
      hasReceipt: boolean;
    };

const statusText: Record<EquipmentStatus, string> = {
  repairing: 'Ta’mirlanmoqda',
  ready: 'Tayyor',
  unrepaired: 'Tuzatilmadi',
  returned: 'Topshirildi',
};

async function sendTopicAudit(
  settings: { token: string; chatId: string },
  thread: number | undefined,
  actor: Pick<User, 'id' | 'fullName'>,
  event: TopicAuditAction,
) {
  const label = event.action === 'viewed' ? 'Qurilma ko‘rildi' : 'Qurilma yangilandi';
  // The staff name is from the authenticated session, not the payload. Do not
  // send customer data, specs, free-form notes, photo URLs or public QR tokens.
  const name = actor.fullName
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const text = [
    '🛠 Ustaxona · Amallar jurnali',
    label,
    `Buyurtma: #${event.orderNumber}`,
    `Xodim: ${name} · ${actor.id.slice(0, 8)}`,
    ...(event.action === 'updated'
      ? [
          ...(event.status ? [`Holat: ${statusText[event.status]}`] : []),
          ...(event.hasRepairNote ? ['Ta’mir izohi yangilandi'] : []),
          ...(event.hasReceipt ? ['Topshirish tasdig‘i yangilandi'] : []),
        ]
      : []),
    `Vaqt (UTC): ${new Date().toISOString()}`,
  ].join('\n');
  try {
    const response = await postTelegram(
      settings,
      'sendMessage',
      {
        text,
        ...(thread !== undefined && { message_thread_id: thread }),
        link_preview_options: { is_disabled: true },
      },
      AbortSignal.timeout(SEND_TIMEOUT_MS),
    );
    if (!response.ok) {
      console.warn('[Telegram] Topic audit rejected', { status: response.status });
      await response.body?.cancel();
    } else if (((await response.json()) as { ok?: boolean } | null)?.ok !== true) {
      console.warn('[Telegram] Topic audit was not accepted');
    }
  } catch {
    console.warn('[Telegram] Topic audit could not be sent');
  }
}

let auditIssue: string | null = null;

/** Name the rejected variable once per isolate; never log its value. The audit
 * feed is otherwise silent, which is hard to diagnose from Telegram. */
function auditConfigIssue(reason: string) {
  if (auditIssue === reason) return;
  auditIssue = reason;
  console.warn('[Telegram] Topic audit is disabled by configuration', { reason });
}

/** Each successful intentional open or saved change attempts a private group
 * post independently of intake notifications. Egress failures never undo a save. */
export function notifyTelegramOfTopicAction(user: User, event: TopicAuditAction) {
  const bot = scopedBot(user.workspaceId);
  if (!bot) {
    auditConfigIssue(isDemo() ? 'DEMO_MODE' : 'TELEGRAM_WORKSPACE_ID-or-TELEGRAM_BOT_TOKEN');
    return;
  }
  const chatId = clean(bot.env.TELEGRAM_AUDIT_CHAT_ID);
  const thread = clean(bot.env.TELEGRAM_AUDIT_THREAD_ID);
  // Negative group/supergroup IDs only. Don't accidentally post this log to
  // the configured intake channel or to a personal chat.
  if (
    !/^-[1-9]\d{0,17}$/.test(chatId) ||
    chatId === clean(bot.env.TELEGRAM_CHAT_ID) ||
    (thread && !/^[1-9]\d{0,8}$/.test(thread))
  ) {
    auditConfigIssue(
      thread && !/^[1-9]\d{0,8}$/.test(thread)
        ? 'TELEGRAM_AUDIT_THREAD_ID'
        : 'TELEGRAM_AUDIT_CHAT_ID',
    );
    return;
  }
  try {
    getCloudflareContext().ctx.waitUntil(
      sendTopicAudit(
        { token: bot.token, chatId },
        thread ? Number(thread) : undefined,
        user,
        event,
      ),
    );
  } catch {
    console.warn('[Telegram] Topic audit could not be scheduled');
  }
}
