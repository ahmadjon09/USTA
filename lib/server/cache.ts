import 'server-only';
import { kvCache } from './env';
import type { Summary } from '@/lib/types';

// Cache aggregate counts only, keyed by a DB-transactionally bumped revision.
// No auth, equipment lists, customer details, public status, or images are cached.
//
// Backing store is a Cloudflare KV namespace (`CACHE` binding) instead of an
// external Redis/Upstash account — one less service and one less bill on the
// Free plan. KV is eventually consistent, which is fine here: the key contains
// the workspace data revision, and a miss simply recomputes from D1.
const TTL_SECONDS = 30;

export async function cachedSummary(
  workspaceId: string,
  revision: number,
  load: () => Promise<Summary>,
): Promise<Summary> {
  const kv = kvCache();
  if (!kv) return load();
  const key = `xolt:summary:${workspaceId}:${revision}`;
  try {
    const hit = await kv.get(key);
    if (hit) return JSON.parse(hit) as Summary;
  } catch {
    /* Cache is best effort; D1 is the source of truth. */
  }
  const result = await load();
  try {
    await kv.put(key, JSON.stringify(result), { expirationTtl: TTL_SECONDS });
  } catch {
    /* KV free tier has a daily write cap; exceeding it must not fail a read. */
  }
  return result;
}
