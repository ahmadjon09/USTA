import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export interface RateBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

// Minimal structural types for the Cloudflare bindings this app uses. Declaring
// them here keeps `tsc --noEmit` working without generated `cloudflare-env.d.ts`.
export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: { changes: number; last_row_id: number; duration: number };
}
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run<T = unknown>(): Promise<D1Result<T>>;
}
export interface D1Database {
  prepare(sql: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(sql: string): Promise<{ count: number; duration: number }>;
}
export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** Minimal structural type for the R2 bucket that stores uploaded photos. */
export interface R2ObjectBody {
  size: number;
  httpMetadata?: { contentType?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | Blob | ReadableStream | string,
    options?: { httpMetadata?: { contentType?: string; cacheControl?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

export interface RuntimeEnv {
  APP_ORIGIN?: string;
  AUTH_SECRET?: string;
  IMGBB_API_KEY?: string;
  GEMINI_API_KEY?: string;
  /** Streaming fill model override; defaults to the repo's Flash-lite choice. */
  GEMINI_VOICE_MODEL?: string;
  TELEGRAM_WORKSPACE_ID?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  TELEGRAM_AUDIT_CHAT_ID?: string;
  TELEGRAM_AUDIT_THREAD_ID?: string;
  TELEGRAM_FORUM_BOT_TOKEN?: string;
  TELEGRAM_FORUM_WEBHOOK_SECRET?: string;
  TELEGRAM_FORUM_CHAT_ID?: string;
  TELEGRAM_FORUM_WORKSPACE_ID?: string;
  PASSWORD_ITERATIONS?: string;
  AUTH_LIMITER?: RateBinding;
  UPLOAD_LIMITER?: RateBinding;
  PUBLIC_LIMITER?: RateBinding;
  [key: string]: unknown;
}

/** All Cloudflare bindings and vars, merged over the process environment. */
export function runtimeEnv(): RuntimeEnv {
  try {
    return { ...process.env, ...getCloudflareContext().env } as RuntimeEnv;
  } catch {
    return process.env as RuntimeEnv;
  }
}

export function binding<T>(name: string): T | undefined {
  try {
    const value = (getCloudflareContext().env as Record<string, unknown>)[name];
    return value as T | undefined;
  } catch {
    return undefined;
  }
}

/** D1 database binding (SQLite). Present on Workers; absent in plain Node. */
export const d1Database = () => binding<D1Database>('DB');

/** KV namespace used for the 30-second aggregate summary cache. */
export const kvCache = () => binding<KVNamespace>('CACHE');

export const isDemo = () =>
  process.env.NODE_ENV !== 'production' && process.env.DEMO_MODE === 'true';

/**
 * R2 bucket for uploaded images (binding `UPLOADS`, declared in wrangler.toml).
 * Absent when the bucket has not been created yet, which is not an error: the
 * upload path falls back to imgbb and then to D1 bytes.
 */
export const r2Uploads = () => binding<R2Bucket>('UPLOADS');
