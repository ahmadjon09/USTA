import 'server-only';
import { runtimeEnv } from './env';
import type { Summary } from '@/lib/types';
// Cache aggregate counts only, keyed by a DB-transactionally bumped revision.
// No auth, equipment lists, customer details, public status, or images are cached here.
export async function cachedSummary(
  workspaceId: string,
  revision: number,
  load: () => Promise<Summary>,
): Promise<Summary> {
  const env = runtimeEnv(),
    url = env.UPSTASH_REDIS_REST_URL,
    token = env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return load();
  const key = `xolt:summary:${workspaceId}:${revision}`;
  const command = async (body: unknown[]) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1500),
    });
    if (!r.ok) throw new Error('cache unavailable');
    return r.json() as Promise<{ result: unknown }>;
  };
  try {
    const hit = (await command(['GET', key])).result;
    if (typeof hit === 'string') return JSON.parse(hit);
  } catch {
    /* Cache is best effort; DB is the source of truth. */
  }
  const result = await load();
  try {
    await command(['SET', key, JSON.stringify(result), 'EX', 30]);
  } catch {}
  return result;
}
