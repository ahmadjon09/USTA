import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
export interface RateBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}
export interface RuntimeEnv {
  APP_ORIGIN?: string;
  AUTH_SECRET?: string;
  IMGBB_API_KEY?: string;
  DATABASE_URL?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  HYPERDRIVE?: { connectionString: string };
  AUTH_LIMITER?: RateBinding;
  UPLOAD_LIMITER?: RateBinding;
  PUBLIC_LIMITER?: RateBinding;
}
export function runtimeEnv(): RuntimeEnv {
  try {
    return { ...process.env, ...getCloudflareContext().env } as RuntimeEnv;
  } catch {
    return process.env as RuntimeEnv;
  }
}
export const isDemo = () =>
  process.env.NODE_ENV !== 'production' && process.env.DEMO_MODE === 'true';

export function isCloudflareRuntime() {
  try {
    getCloudflareContext();
    return true;
  } catch {
    return false;
  }
}
