import { afterEach, describe, expect, it, vi } from 'vitest';
import { R2_USAGE_CACHE_SECONDS, type WorkspaceInventory } from '@/lib/admin-metrics';
import { createR2UsageReader, MAX_R2_LIST_PAGES, systemHealth } from '@/lib/server/system-health';
import type { R2ListPage } from '@/lib/server/env';
import type { Repository } from '@/lib/server/repository';

const cloudflare = vi.hoisted(() => ({ getCloudflareContext: vi.fn() }));
vi.mock('@opennextjs/cloudflare', () => cloudflare);

const prefix = 'uploads/workspace-a/';
const object = (key: string, size: number) => ({ key, size });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  cloudflare.getCloudflareContext.mockReset();
});

describe('R2 workspace usage', () => {
  it('lists only workspace metadata and sums exact counts and bytes across cursors', async () => {
    const list = vi
      .fn<() => Promise<R2ListPage>>()
      .mockResolvedValueOnce({
        objects: [object(prefix + 'first', 500), object('uploads/workspace-b/private', 99_999)],
        truncated: true,
        cursor: 'next',
      })
      .mockResolvedValueOnce({
        objects: [object(prefix + 'second', 1200), object(prefix, 0)],
        truncated: false,
      });
    const result = await createR2UsageReader()({ list }, 'workspace-a');
    expect(result).toEqual({
      state: 'ok',
      count: 2,
      bytes: 1700,
      cached: false,
      checkedAt: expect.any(String),
    });
    expect(list.mock.calls).toEqual([
      [{ prefix, limit: 1000 }],
      [{ prefix, limit: 1000, cursor: 'next' }],
    ]);
    expect(JSON.stringify(result)).not.toMatch(/private|first|second|cursor/);
  });

  it('caches resolved counts only for the current workspace and refreshes them after the TTL', async () => {
    vi.useFakeTimers();
    const list = vi.fn(
      async ({
        prefix,
      }: {
        prefix: string;
        limit: number;
        cursor?: string;
      }): Promise<R2ListPage> => ({
        truncated: false,
        objects: [object(prefix + 'image', prefix.includes('workspace-a') ? 1 : 5)],
      }),
    );
    const read = createR2UsageReader();
    const a = await read({ list }, 'workspace-a');
    expect((await read({ list }, 'workspace-b')).bytes).toBe(5);
    expect(await read({ list }, 'workspace-a')).toEqual({ ...a, cached: true });
    expect(list).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(R2_USAGE_CACHE_SECONDS * 1000 + 1);
    expect((await read({ list }, 'workspace-a')).checkedAt).not.toBe(a.checkedAt);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('distinguishes empty buckets, an absent binding and a failed read', async () => {
    const read = createR2UsageReader();
    const empty = { list: vi.fn().mockResolvedValue({ objects: [], truncated: false }) };
    expect(await read(empty, 'workspace-a')).toMatchObject({ state: 'ok', count: 0, bytes: 0 });
    expect(await read(undefined, 'workspace-a')).toEqual({
      state: 'not-configured',
      cached: false,
      count: null,
      bytes: null,
      checkedAt: null,
    });
    const failed = { list: vi.fn().mockRejectedValue(new Error('private error')) };
    const result = await read(failed, 'workspace-b');
    expect(result).toMatchObject({ state: 'error', count: null, bytes: null });
    expect(JSON.stringify(result)).not.toContain('private error');
  });

  it('briefly caches an error and can recover to an exact empty result', async () => {
    vi.useFakeTimers();
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporarily unavailable'))
      .mockResolvedValueOnce({ objects: [], truncated: false });
    const read = createR2UsageReader();
    expect(await read({ list }, 'workspace-a')).toMatchObject({ state: 'error', cached: false });
    expect(await read({ list }, 'workspace-a')).toMatchObject({ state: 'error', cached: true });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await read({ list }, 'workspace-a')).toMatchObject({
      state: 'ok',
      cached: false,
      count: 0,
      bytes: 0,
    });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('bounds list operations and reports a lower bound instead of a false total', async () => {
    let n = 0;
    const list = vi.fn(
      async (): Promise<R2ListPage> => ({
        truncated: true,
        cursor: String(++n),
        objects: [object(prefix + n, 100)],
      }),
    );
    expect(await createR2UsageReader()({ list }, 'workspace-a')).toMatchObject({
      state: 'partial',
      count: MAX_R2_LIST_PAGES,
      bytes: MAX_R2_LIST_PAGES * 100,
    });
    expect(list).toHaveBeenCalledTimes(MAX_R2_LIST_PAGES);
  });

  it('stops a malformed repeated cursor without inflating the totals', async () => {
    const list = vi.fn().mockResolvedValue({
      truncated: true,
      cursor: 'same',
      objects: [object(prefix + 'same', 100)],
    });
    expect(await createR2UsageReader()({ list }, 'workspace-a')).toMatchObject({
      state: 'error',
      count: null,
    });
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe('system health snapshot', () => {
  it('uses the authenticated workspace inventory and does not claim R2/KV are running in demo', async () => {
    vi.stubEnv('DEMO_MODE', 'true');
    vi.stubEnv('IMGBB_API_KEY', 'fake-do-not-return');
    vi.stubEnv('TELEGRAM_WORKSPACE_ID', 'workspace-a');
    vi.stubEnv('TELEGRAM_CHAT_ID', '@TestChannel');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '12345:fake_bot_configured_in_demo');
    const inventory: WorkspaceInventory = {
      equipment: 3,
      organizations: 2,
      staff: 1,
      activeStaff: 1,
      sessions: 1,
      spareParts: 0,
      eventsLast24h: 1,
      images: [{ location: 'demo', purpose: 'equipment', count: 1, bytes: 480 }],
    };
    const workspaceInventory = vi.fn(async () => inventory);
    const result = await systemHealth(
      { workspaceInventory } as unknown as Repository,
      'workspace-a',
    );
    expect(workspaceInventory).toHaveBeenCalledExactlyOnceWith('workspace-a');
    expect(result).toMatchObject({
      runtime: 'demo',
      database: { state: 'ok' },
      cache: { state: 'not-configured' },
      r2: { state: 'not-configured' },
      imgbbConfigured: false,
      telegramConfigured: false,
      inventory,
    });
    expect(JSON.stringify(result)).not.toContain('fake-do-not-return');
  });

  it('uses the real binding names, accepts a KV miss, and never reads file bodies', async () => {
    const list = vi
      .fn()
      .mockResolvedValue({ objects: [object(prefix + 'image', 200)], truncated: false });
    const get = vi.fn().mockResolvedValue(null);
    const bucket = { list, get: vi.fn(), put: vi.fn(), delete: vi.fn() };
    cloudflare.getCloudflareContext.mockReturnValue({
      env: {
        UPLOADS: bucket,
        CACHE: { get },
        IMGBB_API_KEY: 'private-key',
        TELEGRAM_WORKSPACE_ID: 'workspace-a',
        TELEGRAM_CHAT_ID: '@HiddenTestChannel',
        TELEGRAM_BOT_TOKEN: '12345:fake_token_only_for_health_test',
      },
    });
    const repo = {
      workspaceInventory: vi.fn().mockResolvedValue({ images: [] }),
    } as unknown as Repository;
    const result = await systemHealth(repo, 'workspace-a');
    expect(result).toMatchObject({
      runtime: 'cloudflare',
      database: { state: 'ok' },
      r2: { state: 'ok', count: 1, bytes: 200 },
      cache: { state: 'ok' },
      imgbbConfigured: true,
      telegramConfigured: true,
    });
    expect(get).toHaveBeenCalledExactlyOnceWith('xolt:health:workspace-a');
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bucket.put).not.toHaveBeenCalled();
    expect(bucket.delete).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(
      /private-key|HiddenTestChannel|fake_token_only_for_health_test/,
    );
    expect((await systemHealth(repo, 'different-workspace')).telegramConfigured).toBe(false);
  });

  it('marks a failed registry read as unavailable rather than returning zero inventories', async () => {
    const repo = {
      workspaceInventory: vi.fn().mockRejectedValue(new Error('private SQL')),
    } as unknown as Repository;
    const result = await systemHealth(repo, 'workspace-a');
    expect(result.database.state).toBe('error');
    expect(result.inventory).toBeNull();
    expect(JSON.stringify(result)).not.toContain('private SQL');
  });
});
