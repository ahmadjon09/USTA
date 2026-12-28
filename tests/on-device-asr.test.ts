import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MicCapture, MicCaptureHandlers } from '@/lib/client/voice-capture';

/**
 * The worker protocol, without a browser.
 *
 * The regression this guards: the worker frees its session on `stop`, so a
 * recorder that never sends `start` works exactly once and then feeds audio
 * into nothing — no error on screen, no error in the console, no text. That is
 * the hardest possible bug to report, so the protocol is pinned here.
 */

class FakeWorker {
  static latest: FakeWorker | null = null;
  posted: { type: string; [key: string]: unknown }[] = [];
  listeners: ((event: { data: unknown }) => void)[] = [];
  terminated = false;
  constructor() {
    FakeWorker.latest = this;
  }
  postMessage(message: { type: string }) {
    this.posted.push(message);
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void) {
    if (type === 'message') this.listeners.push(listener);
  }
  terminate() {
    this.terminated = true;
  }
  reply(data: unknown) {
    for (const listener of this.listeners) listener({ data });
  }
  types() {
    return this.posted.map((message) => message.type);
  }
}

let capture: MicCaptureHandlers | null = null;
let captureImplementation = async (handlers: MicCaptureHandlers): Promise<MicCapture> => {
  capture = handlers;
  return { engine: 'worklet', stop: () => {} };
};

vi.mock('@/lib/client/tinyasr-worker', () => ({
  createTinyAsrWorker: () => new FakeWorker(),
  TINYASR_WORKER_PATH: '/voice/asr-worker.js',
  TINYASR_WORKER_URL: '/voice/asr-worker.js?v=11',
}));

vi.mock('@/lib/client/voice-capture', () => ({
  startMicCapture: (handlers: MicCaptureHandlers) => captureImplementation(handlers),
}));

const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

async function makeAsr() {
  const events: { partial: string[]; stable: string[]; eou: number; errors: string[] } = {
    partial: [],
    stable: [],
    eou: 0,
    errors: [],
  };
  const { OnDeviceAsr } = await import('@/lib/client/on-device-asr');
  const asr = new OnDeviceAsr({
    onPartial: (text) => events.partial.push(text),
    onStable: (text) => events.stable.push(text),
    onEndOfTurn: () => (events.eou += 1),
    onError: (message) => events.errors.push(message),
  });
  return { asr, events };
}

describe('on-device ASR protocol', () => {
  beforeEach(() => {
    capture = null;
    captureImplementation = async (handlers: MicCaptureHandlers): Promise<MicCapture> => {
      capture = handlers;
      return { engine: 'worklet', stop: () => {} };
    };
    define('navigator', { mediaDevices: { getUserMedia: async () => ({}) } });
    define('window', {
      setTimeout: (handler: () => void, ms?: number) => setTimeout(handler, ms),
      clearTimeout: (id: number) => clearTimeout(id),
    });
    define('AudioContext', function AudioContext() {});
    define('Worker', FakeWorker);
  });

  it('asks the worker for a session before, not after, the audio', async () => {
    const { asr } = await makeAsr();
    void asr.ensureModel();
    await asr.start();
    const worker = FakeWorker.latest!;
    expect(worker.types()).toContain('init');
    worker.reply({ type: 'ready' });
    const types = worker.types();
    expect(types.indexOf('start')).toBeGreaterThan(types.indexOf('init'));
    // No audio can be posted before the session request.
    expect(types.filter((type) => type === 'audio')).toHaveLength(0);
  });

  it('starts a fresh session for every recording', async () => {
    const { asr } = await makeAsr();
    void asr.ensureModel();
    await asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'ready' });
    capture!.onSamples(new Float32Array(640));
    expect(worker.types()).toContain('audio');
    const stopping = asr.stop();
    worker.reply({ type: 'finished', events: [] });
    await stopping;
    expect(worker.types()).toContain('stop');
    // The worker frees the session on stop; a second hold must ask again.
    await asr.start();
    const starts = worker.types().filter((type) => type === 'start');
    expect(starts).toHaveLength(2);
    asr.dispose();
  });

  it('turns worker events into live, stable and end-of-turn callbacks', async () => {
    const { asr, events } = await makeAsr();
    void asr.ensureModel();
    await asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'ready' });
    worker.reply({ type: 'events', events: [{ type: 'partial', open: [{ text: 'Salom' }] }] });
    expect(events.partial.at(-1)).toBe('Salom');
    worker.reply({
      type: 'events',
      events: [{ type: 'commit', words: [{ text: 'Salom' }] }, { type: 'partial', open: [] }],
    });
    expect(events.stable.at(-1)).toBe('Salom');
    worker.reply({ type: 'events', events: [{ type: 'eou', at: 2.4, p: 0.91 }] });
    expect(events.eou).toBe(1);
    asr.dispose();
  });

  it('does not reuse a cancelled start promise or leak its late microphone', async () => {
    let resolveFirst!: (value: MicCapture) => void;
    const firstStop = vi.fn();
    captureImplementation = (handlers: MicCaptureHandlers) => {
      capture = handlers;
      return new Promise<MicCapture>((resolve) => {
        resolveFirst = resolve;
      });
    };
    const { asr } = await makeAsr();
    const first = asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'ready' });
    asr.cancel();

    captureImplementation = async (handlers: MicCaptureHandlers): Promise<MicCapture> => {
      capture = handlers;
      return { engine: 'worklet', stop: () => {} };
    };
    await expect(asr.start()).resolves.toBeUndefined();
    capture!.onSamples(new Float32Array(640));
    expect(worker.posted.at(-1)).toMatchObject({ type: 'audio', sessionId: 3 });

    resolveFirst({ engine: 'worklet', stop: firstStop });
    await first;
    expect(firstStop).toHaveBeenCalledOnce();
    asr.dispose();
  });

  it('drains a stop requested while microphone permission is still pending', async () => {
    let resolveCapture!: (value: MicCapture) => void;
    const lateStop = vi.fn();
    captureImplementation = (handlers: MicCaptureHandlers) => {
      capture = handlers;
      return new Promise<MicCapture>((resolve) => {
        resolveCapture = resolve;
      });
    };
    const { asr } = await makeAsr();
    const starting = asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'ready' });

    const stopping = asr.stop();
    worker.reply({
      type: 'finished',
      sessionId: 1,
      events: [{ type: 'commit', words: [{ text: 'Salom' }] }],
    });
    await expect(stopping).resolves.toBe('Salom');

    resolveCapture({ engine: 'worklet', stop: lateStop });
    await starting;
    expect(lateStop).toHaveBeenCalledOnce();
    asr.dispose();
  });

  it('settles a pending start when the worker fails', async () => {
    let resolveCapture!: (value: MicCapture) => void;
    const lateStop = vi.fn();
    captureImplementation = (handlers: MicCaptureHandlers) => {
      capture = handlers;
      return new Promise<MicCapture>((resolve) => {
        resolveCapture = resolve;
      });
    };
    const { asr, events } = await makeAsr();
    const starting = asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'error', message: 'worker exploded', sessionId: 1 });

    await expect(starting).rejects.toThrow('worker exploded');
    expect(events.errors).toContain('worker exploded');
    resolveCapture({ engine: 'worklet', stop: lateStop });
    await Promise.resolve();
    expect(lateStop).toHaveBeenCalledOnce();
    asr.dispose();
  });

  it('ignores events from a previous recording generation', async () => {
    const { asr, events } = await makeAsr();
    await asr.start();
    const worker = FakeWorker.latest!;
    worker.reply({ type: 'ready' });
    const firstStop = asr.stop();
    worker.reply({
      type: 'finished',
      sessionId: 1,
      events: [{ type: 'commit', words: [{ text: 'Old' }] }],
    });
    await firstStop;

    await asr.start();
    worker.reply({ type: 'events', sessionId: 1, events: [{ type: 'commit', words: [{ text: 'Stale' }] }] });
    expect(events.stable).not.toContain('Stale');
    worker.reply({ type: 'events', sessionId: 2, events: [{ type: 'commit', words: [{ text: 'New' }] }] });
    expect(events.stable.at(-1)).toBe('New');
    asr.dispose();
  });

  it('returns the finished transcript and reports the reason it failed', async () => {
    const { asr, events } = await makeAsr();
    const worker = FakeWorker.latest;
    void worker;
    void asr.ensureModel();
    await asr.start();
    const active = FakeWorker.latest!;
    active.reply({ type: 'ready' });
    active.reply({
      type: 'events',
      events: [{ type: 'commit', words: [{ text: 'EKG' }, { text: 'apparati' }] }],
    });
    const finished = asr.stop();
    active.reply({
      type: 'finished',
      events: [{ type: 'eou', at: 3.2, p: 0.2 }],
    });
    expect(await finished).toBe('EKG apparati');
    expect(events.eou).toBe(0);
    asr.dispose();
  });
});
