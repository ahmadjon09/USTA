import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyTelegramOfIntake, telegramConfigured } from '@/lib/server/telegram';

const cloudflare = vi.hoisted(() => ({ getCloudflareContext: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => cloudflare);

// Synthetic settings: fetch is always stubbed, so these tests never send a message.
const configuredWorkspace = 'workspace-a';
const token = '1234567890:fake_token_for_test_only';
const settings = {
  TELEGRAM_WORKSPACE_ID: configuredWorkspace,
  TELEGRAM_CHAT_ID: '-1001234567890',
  TELEGRAM_BOT_TOKEN: token,
};
const intake = {
  name: 'EKG\napparati ⚡ <b>Model A</b> & @test_model',
  orderNumber: '000042',
  ownerName: 'Customer not for Telegram',
  phone: '+998901111111',
  serialNumber: 'private serial',
  organizationName: 'private organization',
  publicToken: 'private customer QR token',
  photoUrl: '/api/images/private',
  issue: 'private notes',
};
const headline = '📥 Yangi apparat qabul qilindi';
const deviceName = 'EKG apparati ⚡ <b>Model A</b> & @test_model';
const footer = 'USTAXONA · Qabul bildirishnomasi';
const unknownMethod = () =>
  Response.json(
    { ok: false, error_code: 404, description: 'Not Found: method not found' },
    { status: 404 },
  );
const fetchMock = vi.fn<typeof fetch>();
const waitUntil = vi.fn<(task: Promise<void>) => void>();
function worker(env: Record<string, unknown> = settings) {
  cloudflare.getCloudflareContext.mockReturnValue({ env, ctx: { waitUntil } });
}

beforeEach(() => {
  vi.stubEnv('DEMO_MODE', 'false');
  vi.stubGlobal('fetch', fetchMock);
  worker();
  fetchMock.mockResolvedValue(Response.json({ ok: true }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('Telegram intake delivery', () => {
  it('posts a single native rich notice and keeps device text literal and private fields out', async () => {
    expect(telegramConfigured(configuredWorkspace)).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled(); // health does not send any probe
    const result = notifyTelegramOfIntake(configuredWorkspace, intake);
    expect(result).toBeUndefined();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchMock.mock.calls[0];
    expect(endpoint).toBe(`https://api.telegram.org/bot${token}/sendRichMessage`);
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'manual',
      signal: expect.any(AbortSignal),
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      chat_id: settings.TELEGRAM_CHAT_ID,
      rich_message: {
        skip_entity_detection: true,
        blocks: [
          { type: 'heading', size: 2, text: headline },
          {
            type: 'paragraph',
            text: [
              { type: 'bold', text: 'Buyurtma: ' },
              { type: 'code', text: '#000042' },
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
          { type: 'footer', text: footer },
        ],
      },
    });
  });

  it('downgrades to a formatted classic post only when the rich method is missing', async () => {
    fetchMock.mockResolvedValueOnce(unknownMethod());
    notifyTelegramOfIntake(configuredWorkspace, intake);
    await waitUntil.mock.calls[0][0];
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [rich, classic] = fetchMock.mock.calls;
    expect(rich[0]).toBe(`https://api.telegram.org/bot${token}/sendRichMessage`);
    expect(classic[0]).toBe(`https://api.telegram.org/bot${token}/sendMessage`);
    expect(classic[1]?.signal).toBe(rich[1]?.signal); // both attempts share the same deadline
    const { text, entities, ...options } = JSON.parse(String(classic[1]?.body)) as {
      text: string;
      entities: { type: string; offset: number; length: number }[];
    };
    expect(text).toBe(`${headline}\n\nBuyurtma: #000042\n🔧 Apparat: ${deviceName}\n\n${footer}`);
    expect(
      entities.map(({ type, offset, length }) => [type, text.slice(offset, offset + length)]),
    ).toEqual([
      ['bold', headline],
      ['code', '#000042'],
      ['italic', footer],
    ]);
    expect(options).toEqual({
      chat_id: settings.TELEGRAM_CHAT_ID,
      link_preview_options: { is_disabled: true },
    });
  });

  it('does not recurse if the classic method is rejected too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(unknownMethod()).mockResolvedValueOnce(unknownMethod());
    notifyTelegramOfIntake(configuredWorkspace, intake);
    await waitUntil.mock.calls[0][0];
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledExactlyOnceWith('[Telegram] Intake notification rejected', {
      status: 404,
    });
  });

  it('skips demo and other workspaces even when the same deployment has a bot', () => {
    expect(telegramConfigured('workspace-b')).toBe(false);
    notifyTelegramOfIntake('workspace-b', intake);
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DEMO_MODE', 'true');
    expect(telegramConfigured(configuredWorkspace)).toBe(false);
    notifyTelegramOfIntake(configuredWorkspace, intake);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { TELEGRAM_WORKSPACE_ID: '' },
    { TELEGRAM_CHAT_ID: 'https://t.me/+invite-not-a-chat-id' },
    { TELEGRAM_CHAT_ID: '123456789' },
    { TELEGRAM_BOT_TOKEN: 'wrong/token' },
  ])('does not post when a binding is missing or malformed: %j', (override) => {
    worker({ ...settings, ...override });
    expect(telegramConfigured(configuredWorkspace)).toBe(false);
    notifyTelegramOfIntake(configuredWorkspace, intake);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts an @username channel without fetching a chat list', async () => {
    worker({ ...settings, TELEGRAM_CHAT_ID: '@UstaxonaTest' });
    notifyTelegramOfIntake(configuredWorkspace, intake);
    await waitUntil.mock.calls[0][0];
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).chat_id).toBe('@UstaxonaTest');
  });

  it.each([302, 400, 403, 404, 429, 500])(
    'does not retry on HTTP %i without an explicit method-not-found response',
    async (status) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      fetchMock.mockResolvedValueOnce(
        Response.json(
          { ok: false, error_code: status, description: 'private channel data' },
          { status, headers: { Location: 'https://example.invalid/' } },
        ),
      );
      notifyTelegramOfIntake(configuredWorkspace, intake);
      await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledExactlyOnceWith('[Telegram] Intake notification rejected', {
        status,
      });
    },
  );

  it('does not retry or expose the token after a network error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error(`secret URL https://api.telegram.org/bot${token}`));
    expect(() => notifyTelegramOfIntake(configuredWorkspace, intake)).not.toThrow();
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[Telegram] Intake notification could not be sent',
    );
  });

  it('still returns if the execution context cannot schedule a notification', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('TELEGRAM_WORKSPACE_ID', settings.TELEGRAM_WORKSPACE_ID);
    vi.stubEnv('TELEGRAM_CHAT_ID', settings.TELEGRAM_CHAT_ID);
    vi.stubEnv('TELEGRAM_BOT_TOKEN', settings.TELEGRAM_BOT_TOKEN);
    cloudflare.getCloudflareContext.mockImplementation(() => {
      throw new Error('context missing');
    });
    expect(() => notifyTelegramOfIntake(configuredWorkspace, intake)).not.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[Telegram] Intake notification could not be scheduled',
    );
  });
});
