import { describe, expect, it } from 'vitest';
import {
  TINYASR_CACHE_NAME,
  TINYASR_ENGINE_CACHE_NAME,
  TINYASR_LEGACY_MODEL_URL,
  TINYASR_MODEL_URL,
  TINYASR_VAD_URL,
  TINYASR_WASM_URL,
  deleteTinyAsrModel,
  downloadTinyAsrModel,
  getTinyAsrCacheStatus,
} from '@/lib/client/tinyasr-store';

/**
 * The settings card is a promise: one button, and the recognizer works offline.
 * These tests hold the store to it — the engine (wasm + VAD) is cached with the
 * model, counted in the size, and removed by the same button.
 */
describe('tinyasr settings: one button, a whole offline recognizer', () => {
  class FakeCache {
    entries = new Map<string, Response>();
    async match(url: string) {
      return this.entries.get(String(url));
    }
    async put(url: string, response: Response) {
      this.entries.set(String(url), response.clone());
    }
    async delete(url: string) {
      return this.entries.delete(String(url));
    }
  }
  class FakeCaches {
    caches = new Map<string, FakeCache>();
    async open(name: string) {
      if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
      return this.caches.get(name);
    }
    async delete(name: string) {
      return this.caches.delete(name);
    }
  }
  const body = (bytes: number) => new Response(new Uint8Array(bytes));
  // The store talks to `window.caches`; there is no `window` in a node test,
  // so the test *is* the window for the duration of one case.
  const withGlobals = async (
    run: (caches: FakeCaches) => Promise<void>,
    fetchImpl?: (url: string) => Promise<Response>,
  ) => {
    const caches = new FakeCaches();
    const scope = globalThis as unknown as { window?: unknown };
    const previousWindow = scope.window;
    scope.window = { caches };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (fetchImpl ??
      (async (url: string) => body(String(url).endsWith('.gz') ? 64 : 32))) as never;
    try {
      await run(caches);
    } finally {
      globalThis.fetch = realFetch;
      if (previousWindow === undefined) delete scope.window;
      else scope.window = previousWindow;
    }
  };

  it('downloads the engine with the model, not only the model', async () => {
    await withGlobals(async (caches) => {
      const status = await downloadTinyAsrModel();
      expect(status.cached).toBe(true);
      const engine = (await caches.open(TINYASR_ENGINE_CACHE_NAME))!;
      // Without the wasm and the VAD the model alone cannot recognise anything,
      // which is exactly the bug the settings card used to hide.
      expect(engine.entries.has(TINYASR_WASM_URL)).toBe(true);
      expect(engine.entries.has(TINYASR_VAD_URL)).toBe(true);
      const models = (await caches.open(TINYASR_CACHE_NAME))!;
      expect(models.entries.has(TINYASR_MODEL_URL)).toBe(true);
    });
  });

  it('counts the engine in the size and clears it with the model', async () => {
    await withGlobals(async (caches) => {
      await downloadTinyAsrModel();
      const status = await getTinyAsrCacheStatus();
      expect(status.cached).toBe(true);
      // The fake bodies are 64 bytes for the two `.gz` files (model, VAD) and
      // 32 for the wasm: only the engine cache can make the total 160.
      expect(status.sizeBytes).toBe(160);
      expect(await deleteTinyAsrModel()).toBe(true);
      expect((await caches.open(TINYASR_CACHE_NAME))?.entries.size).toBe(0);
      expect(caches.caches.has(TINYASR_ENGINE_CACHE_NAME)).toBe(false);
      expect((await getTinyAsrCacheStatus()).cached).toBe(false);
    });
  });

  it('finishes a cached model without downloading the archive again', async () => {
    const requested: string[] = [];
    await withGlobals(
      async (caches) => {
        const models = (await caches.open(TINYASR_CACHE_NAME))!;
        await models.put(TINYASR_MODEL_URL, body(64));
        const status = await downloadTinyAsrModel();
        expect(status.cached).toBe(true);
        expect(status.sizeBytes).toBe(160);
      },
      async (url) => {
        requested.push(String(url));
        return body(String(url).endsWith('.gz') ? 64 : 32);
      },
    );
    expect(requested).toEqual([TINYASR_WASM_URL, TINYASR_VAD_URL]);
  });

  it('does not turn a pinned URL failure into a mutable main-branch download', async () => {
    const requested: string[] = [];
    await withGlobals(
      async () => {
        await expect(downloadTinyAsrModel()).rejects.toThrow('HTTP 404');
      },
      async (url) => {
        requested.push(String(url));
        if (String(url) === TINYASR_LEGACY_MODEL_URL) return body(64);
        return new Response('missing', { status: 404 });
      },
    );
    expect(requested).toEqual([TINYASR_MODEL_URL]);
  });
});
