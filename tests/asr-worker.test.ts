import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

type Message = Record<string, unknown>;

/** A tiny WASM/C-ABI fake; the worker itself is the code under test. */
function harness(fetchImpl?: (url: string) => Promise<Response>) {
  const source = readFileSync(new URL('../public/voice/asr-worker.js', import.meta.url), 'utf8');
  const messages: Message[] = [];
  const fetchCalls: string[] = [];
  const caches = new Map<string, Map<string, Response>>();
  const cache = (name: string) => {
    if (!caches.has(name)) caches.set(name, new Map());
    return caches.get(name)!;
  };
  const cacheApi = {
    async open(name: string) {
      const entries = cache(name);
      return {
        async match(url: string) {
          return entries.get(String(url))?.clone();
        },
        async put(url: string, response: Response) {
          entries.set(String(url), response.clone());
        },
        async delete(url: string) {
          return entries.delete(String(url));
        },
      };
    },
  };

  const buffer = new ArrayBuffer(1024 * 1024);
  const bytes = new Uint8Array(buffer);
  let allocation = 1024;
  let nextSession = 10;
  const allocate = (size: number) => {
    const pointer = allocation;
    allocation = (allocation + size + 7) & ~7;
    if (allocation > bytes.length) throw new Error('fake WASM memory exhausted');
    return pointer;
  };
  const jsonPointer = (value: unknown) => {
    const encoded = new TextEncoder().encode(`${JSON.stringify(value)}\0`);
    const pointer = allocate(encoded.length);
    bytes.set(encoded, pointer);
    return pointer;
  };
  const fakeExports: Record<string, unknown> = {
    memory: { buffer },
    tinyasr_alloc: allocate,
    tinyasr_dealloc: () => {},
    tinyasr_load: () => 1,
    tinyasr_free: () => {},
    tinyasr_clock: () => () => 0,
    tinyasr_session_new: () => ++nextSession,
    tinyasr_session_free: () => {},
    tinyasr_session_set_context: () => {},
    tinyasr_session_push: () => jsonPointer([{ type: 'partial', open: [{ text: 'speech' }] }]),
    tinyasr_session_finish: () => jsonPointer([{ type: 'commit', words: [{ text: 'done' }] }]),
    tinyasr_version: () => 10,
    tinyasr_chunk_ms: () => 320,
  };
  class FakeInstance {
    exports = fakeExports;
  }
  const self = {
    postMessage: (message: Message) => messages.push(message),
    crossOriginIsolated: false,
    navigator: {},
    onmessage: null as null | ((event: { data: Message }) => unknown),
  };
  const context = vm.createContext({
    self,
    console: { warn() {}, error() {}, log() {} },
    WebAssembly: { compile: async () => ({}), Instance: FakeInstance },
    caches: cacheApi,
    fetch: async (url: string) => {
      fetchCalls.push(String(url));
      if (fetchImpl) return await fetchImpl(String(url));
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });
    },
    Response,
    Blob,
    DecompressionStream,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Float32Array,
    ArrayBuffer,
    SharedArrayBuffer,
    Atomics,
    performance,
    setTimeout,
    clearTimeout,
    URL,
  });
  vm.runInContext(source, context, { filename: 'asr-worker.js' });
  return {
    messages,
    fetchCalls,
    cache,
    async send(data: Message) {
      return await self.onmessage?.({ data });
    },
  };
}

const init = (overrides: Message = {}): Message => ({
  type: 'init',
  wasmUrl: 'https://assets.test/pinned/tinyasr.wasm',
  vadUrl: 'https://assets.test/pinned/vad.onnx.gz',
  modelUrl: 'https://assets.test/pinned/uz.tzf.gz',
  language: 'uz-Latn',
  modelCacheName: 'models',
  engineCacheName: 'engine',
  ...overrides,
});

describe('static TinyASR worker protocol', () => {
  it('uses legacy entries only as cache aliases, never as network fallbacks', async () => {
    const worker = harness();
    const alias = 'https://assets.test/main/uz.tzf.gz';
    const models = worker.cache('models');
    await models.set(alias, new Response(new Uint8Array([7])));
    await worker.send(init({ fallbackModelUrl: alias }));
    expect(worker.fetchCalls).not.toContain(alias);
    expect(models.has(init().modelUrl as string)).toBe(true);
    expect(models.has(alias)).toBe(false);
    expect(worker.messages.some((message) => message.type === 'ready')).toBe(true);
  });

  it('does not fetch a mutable alias after the pinned URL fails', async () => {
    const alias = 'https://assets.test/main/tinyasr.wasm';
    const worker = harness(async (url) => {
      if (url === 'https://assets.test/missing.wasm') {
        return new Response('missing', { status: 404 });
      }
      return new Response(new Uint8Array([7]));
    });
    await worker.send(init({ wasmUrl: 'https://assets.test/missing.wasm', fallbackWasmUrl: alias }));
    expect(worker.fetchCalls).toEqual(['https://assets.test/missing.wasm']);
    expect(worker.fetchCalls).not.toContain(alias);
    expect(worker.messages.some((message) => message.type === 'error')).toBe(true);
  });

  it('tags audio, cancellation and final events with the recording id', async () => {
    const worker = harness();
    await worker.send(init());
    await worker.send({ type: 'start', language: 'uz-Latn', sessionId: 7 });
    await worker.send({ type: 'audio', sessionId: 7, samples: new Float32Array(640) });
    await worker.send({ type: 'cancel', sessionId: 7 });
    await worker.send({ type: 'audio', sessionId: 7, samples: new Float32Array(640) });
    await worker.send({ type: 'start', language: 'uz-Latn', sessionId: 8 });
    await worker.send({ type: 'audio', sessionId: 8, samples: new Float32Array(640) });
    await worker.send({ type: 'stop', sessionId: 8 });

    const events = worker.messages.filter((message) => message.type === 'events');
    expect(events.map((message) => message.sessionId)).toEqual([7, 8]);
    const finished = worker.messages.find((message) => message.type === 'finished');
    expect(finished).toMatchObject({ sessionId: 8 });
  });
});
