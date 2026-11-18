import 'server-only';
import {
  R2_USAGE_CACHE_SECONDS,
  type R2Usage,
  type ReadHealth,
  type SystemHealth,
} from '@/lib/admin-metrics';
import { isCloudflareRuntime, isDemo, kvCache, r2Uploads, runtimeEnv, type R2Bucket } from './env';
import { r2WorkspacePrefix } from './image-store';
import type { Repository } from './repository';
import { telegramConfigured } from './telegram';

export const MAX_R2_LIST_PAGES = 10;
const R2_PAGE_SIZE = 1000;
const MAX_CACHED_WORKSPACES = 64;
type ListBucket = Pick<R2Bucket, 'list'>;

/** Metadata only: never fetch image bodies or return keys to the browser. */
async function scanR2(bucket: ListBucket, workspaceId: string): Promise<R2Usage> {
  const prefix = r2WorkspacePrefix(workspaceId);
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let count = 0;
  let bytes = 0;
  for (let page = 0; page < MAX_R2_LIST_PAGES; page++) {
    const result = await bucket.list({
      prefix,
      limit: R2_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
    for (const object of result.objects) {
      if (!object.key.startsWith(prefix) || object.key === prefix) continue;
      count++;
      bytes += object.size;
    }
    if (!result.truncated)
      return { state: 'ok', cached: false, count, bytes, checkedAt: new Date().toISOString() };
    if (!result.cursor || cursors.has(result.cursor)) throw new Error('Invalid R2 list cursor');
    cursors.add(result.cursor);
    cursor = result.cursor;
  }
  // Cap Class A list operations per request. Never pass a partial scan off as
  // the bucket total; the D1 registry still supplies its own exact counts.
  return { state: 'partial', cached: false, count, bytes, checkedAt: new Date().toISOString() };
}

export function createR2UsageReader() {
  // Cache resolved, tenant-scoped totals only. Don't keep promises or bucket
  // handles from one Worker request and attempt to reuse their I/O in another.
  const cache = new Map<string, { usage: R2Usage; until: number }>();
  return async (bucket: ListBucket | undefined, workspaceId: string): Promise<R2Usage> => {
    if (!bucket)
      return { state: 'not-configured', cached: false, count: null, bytes: null, checkedAt: null };
    const cached = cache.get(workspaceId);
    if (cached && cached.until > Date.now()) return { ...cached.usage, cached: true };
    let usage: R2Usage;
    try {
      usage = await scanR2(bucket, workspaceId);
    } catch {
      usage = {
        state: 'error',
        cached: false,
        count: null,
        bytes: null,
        checkedAt: new Date().toISOString(),
      };
    }
    cache.delete(workspaceId);
    const oldest = cache.keys().next();
    if (cache.size >= MAX_CACHED_WORKSPACES && !oldest.done) cache.delete(oldest.value);
    cache.set(workspaceId, {
      usage,
      until: Date.now() + (usage.state === 'error' ? 10 : R2_USAGE_CACHE_SECONDS) * 1000,
    });
    return usage;
  };
}
const readR2Usage = createR2UsageReader();

async function probe<T>(read: () => Promise<T>): Promise<{ result: T | null; health: ReadHealth }> {
  const start = Date.now();
  try {
    const result = await read();
    return { result, health: { state: 'ok', elapsedMs: Date.now() - start } };
  } catch {
    return { result: null, health: { state: 'error', elapsedMs: Date.now() - start } };
  }
}

/** On-demand workspace snapshot, called only after server-side admin checks. */
export async function systemHealth(repo: Repository, workspaceId: string): Promise<SystemHealth> {
  const demo = isDemo();
  const kv = demo ? undefined : kvCache();
  const bucket = demo ? undefined : r2Uploads();
  const [db, cache, r2] = await Promise.all([
    probe(() => repo.workspaceInventory(workspaceId)),
    // A successful miss is a successful KV read. No probe writes or keys returned.
    kv ? probe(() => kv.get(`xolt:health:${workspaceId}`)) : null,
    readR2Usage(bucket, workspaceId),
  ]);
  return {
    checkedAt: new Date().toISOString(),
    runtime: demo ? 'demo' : isCloudflareRuntime() ? 'cloudflare' : 'server',
    database: db.health,
    cache: cache?.health ?? { state: 'not-configured', elapsedMs: null },
    r2,
    imgbbConfigured: !demo && !!runtimeEnv().IMGBB_API_KEY,
    telegramConfigured: telegramConfigured(workspaceId),
    inventory: db.result,
  };
}
