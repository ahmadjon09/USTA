import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { CAPTURE_WORKLET_URL, startMicCapture } from '@/lib/client/voice-capture';
import { TINYASR_WORKER_PATH, TINYASR_WORKER_URL } from '@/lib/client/tinyasr-worker';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');

describe('voice files are static, so what ships is what runs', () => {
  it('starts the recognizer worker from a same-origin file, not a blob', () => {
    // A blob built from `Function.prototype.toString()` is at the mercy of the
    // bundler: one injected helper and the worker dies with a ReferenceError
    // inside a worker nobody can see. A static file cannot drift that way.
    expect(TINYASR_WORKER_PATH).toBe('/voice/asr-worker.js');
    expect(TINYASR_WORKER_URL.startsWith(`${TINYASR_WORKER_PATH}?v=`)).toBe(true);
    const client = read('../lib/client/tinyasr-worker.ts');
    expect(client).not.toContain('createObjectURL');
    expect(client).not.toContain('tinyAsrWorkerMain');
    expect(CAPTURE_WORKLET_URL.startsWith('/voice/')).toBe(true);
  });

  it('registers the worker message handler the client talks to', () => {
    // Compiling the file catches a syntax error that the bundler would have
    // caught for us if this were a bundled module.
    const source = read('../public/voice/asr-worker.js');
    const fake = { onmessage: null as unknown, postMessage() {} };
    new Function('self', source)(fake);
    expect(typeof fake.onmessage).toBe('function');
    // The protocol the client posts and expects back.
    for (const type of ['init', 'start', 'audio', 'stop', 'cancel', 'dispose']) {
      expect(source).toContain(`type === '${type}'`);
    }
    for (const type of ['progress', 'ready', 'events', 'finished', 'error']) {
      expect(source).toContain(`type: '${type}'`);
    }
  });

  it('batches microphone frames in the audio thread', () => {
    const source = read('../public/voice/capture-worklet.js');
    let registered: string | null = null;
    let Processor: new () => {
      port: { postMessage(data: Float32Array, transfer: ArrayBuffer[]): void };
      process(inputs: Float32Array[][]): boolean;
    } = Object as never;
    new Function(
      'AudioWorkletProcessor',
      'registerProcessor',
      'sampleRate',
      source,
    )(
      class {
        port = { postMessage() {} };
      },
      (name: string, ctor: typeof Processor) => {
        registered = name;
        Processor = ctor;
      },
      48000,
    );
    expect(registered).toBe('usta-capture');
    const posted: { data: Float32Array; transfer: ArrayBuffer[] }[] = [];
    const processor = new Processor();
    processor.port = {
      postMessage: (data, transfer) => posted.push({ data, transfer }),
    };
    // 2048 device-rate frames at 48 kHz become about 683 samples at 16 kHz;
    // the worklet emits the first fixed 640-sample (40 ms) chunk and retains
    // the remainder for the next one.
    for (let i = 0; i < 16; i++) processor.process([[new Float32Array(128).fill(0.5)]]);
    expect(posted).toHaveLength(1);
    expect(posted[0].data).toHaveLength(640);
    expect(posted[0].data.at(-1)).toBeCloseTo(0.5, 5);
    // Transferred, not copied: the audio thread must not keep the buffer.
    expect(posted[0].transfer).toHaveLength(1);
  });
});

/** The smallest Web Audio graph the capture module actually touches. */
class FakeNode {
  connected: FakeNode[] = [];
  connect(node: FakeNode) {
    this.connected.push(node);
    return node;
  }
  disconnect() {
    this.connected = [];
  }
}
class FakeGain extends FakeNode {
  gain = { value: 1 };
}
class FakeScriptProcessor extends FakeNode {
  onaudioprocess: ((event: { inputBuffer: { getChannelData(): Float32Array } }) => void) | null =
    null;
  fire(samples: Float32Array) {
    this.onaudioprocess?.({ inputBuffer: { getChannelData: () => samples } });
  }
}
class FakeContext {
  state = 'running';
  sampleRate = 48_000;
  destination = new FakeNode();
  audioWorklet?: { addModule(url: string): Promise<void> };
  processors: FakeScriptProcessor[] = [];
  createMediaStreamSource() {
    return new FakeNode();
  }
  createGain() {
    return new FakeGain();
  }
  createScriptProcessor() {
    const node = new FakeScriptProcessor();
    this.processors.push(node);
    return node;
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
}

interface Harness {
  context: FakeContext;
  worklets: { port: { onmessage: ((event: { data: Float32Array }) => void) | null } }[];
}

function installBrowser(options: { worklet: boolean; trackStop?: () => void }) {
  const harness: Harness = { context: new FakeContext(), worklets: [] };
  if (options.worklet) {
    harness.context.audioWorklet = { addModule: async () => {} };
  }
  class FakeWorkletNode extends FakeNode {
    port: { onmessage: ((event: { data: Float32Array }) => void) | null } = { onmessage: null };
    onprocessorerror: (() => void) | null = null;
    constructor() {
      super();
      harness.worklets.push(this);
    }
  }
  // `navigator` is a getter-only global in Node, so every stub goes in by
  // descriptor and is restored exactly.
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const stub = (name: string, value: unknown) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  stub('window', { AudioContext: function () { return harness.context; } });
  stub('navigator', {
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: options.trackStop ?? (() => {}) }],
      }),
    },
  });
  stub('AudioWorkletNode', FakeWorkletNode);
  return {
    harness,
    restore() {
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

describe('microphone capture', () => {
  it('streams 16 kHz frames from the AudioWorklet', async () => {
    const { harness, restore } = installBrowser({ worklet: true });
    try {
      const frames: Float32Array[] = [];
      const capture = await startMicCapture({ onSamples: (pcm) => frames.push(pcm) });
      expect(capture.engine).toBe('worklet');
      // The worklet has already resampled: the main thread must not resample
      // this 640-sample (40 ms) chunk a second time.
      harness.worklets[0].port.onmessage?.({ data: new Float32Array(640).fill(0.25) });
      expect(frames).toHaveLength(1);
      expect(frames[0]).toHaveLength(640);
      expect(frames[0][0]).toBeCloseTo(0.25, 5);
      capture.stop();
    } finally {
      restore();
    }
  });

  it('falls back to the script processor when the worklet cannot load', async () => {
    const { harness, restore } = installBrowser({ worklet: true });
    harness.context.audioWorklet = {
      addModule: async () => {
        throw new Error('Refused to load the worklet (CSP)');
      },
    };
    try {
      const frames: Float32Array[] = [];
      const engines: string[] = [];
      const capture = await startMicCapture({
        onSamples: (pcm) => frames.push(pcm),
        onEngine: (engine) => engines.push(engine),
      });
      expect(capture.engine).toBe('script');
      expect(engines).toEqual(['script']);
      harness.context.processors[0].fire(new Float32Array(4096).fill(0.1));
      expect(frames[0]).toHaveLength(1365);
      capture.stop();
    } finally {
      restore();
    }
  });

  it('reports the microphone level while capturing', async () => {
    const { harness, restore } = installBrowser({ worklet: true });
    try {
      const levels: number[] = [];
      const capture = await startMicCapture({ onSamples: () => {}, onLevel: (l) => levels.push(l) });
      harness.worklets[0].port.onmessage?.({ data: new Float32Array(640).fill(0.5) });
      expect(levels).toHaveLength(1);
      expect(levels[0]).toBeGreaterThan(0);
      capture.stop();
    } finally {
      restore();
    }
  });

  it('releases the microphone and context when audio graph setup fails', async () => {
    const trackStop = vi.fn();
    const { harness, restore } = installBrowser({ worklet: true, trackStop });
    const close = vi.fn(() => Promise.resolve());
    harness.context.close = close;
    harness.context.createMediaStreamSource = () => {
      throw new Error('graph failed');
    };
    try {
      await expect(startMicCapture({ onSamples: () => {} })).rejects.toThrow('graph failed');
      expect(trackStop).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      restore();
    }
  });
});
