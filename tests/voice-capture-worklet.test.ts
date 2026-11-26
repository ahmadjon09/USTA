import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

// Worklet brauzerda audio oqimida yuradi. Bu test uni Node'da yuklab,
// PCM natijasi eski ScriptProcessor hisobi bilan bir xil ekanini tekshiradi.
const TARGET_SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 4096;

function originalResample(input: Float32Array, sampleRate: number) {
  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const bytes = new Uint8Array(outputLength * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < outputLength; index++) {
    const start = Math.floor(index * ratio);
    const end = Math.max(start + 1, Math.min(input.length, Math.floor((index + 1) * ratio)));
    let sum = 0;
    for (let sample = start; sample < end; sample++) sum += input[sample] ?? 0;
    const scaled = Math.max(-1, Math.min(1, sum / (end - start)));
    view.setInt16(index * 2, scaled < 0 ? scaled * 0x8000 : scaled * 0x7fff, true);
  }
  return bytes;
}

type CapturedFrame = { rms: number; pcm: ArrayBuffer };

function loadProcessor(sampleRate: number) {
  const messages: CapturedFrame[] = [];
  let registered: { name: string; ctor: new () => any } | null = null;
  const sandbox: Record<string, unknown> = {
    sampleRate,
    AudioWorkletProcessor: class {
      port = {
        postMessage: (message: CapturedFrame) => messages.push(message),
        onmessage: null as ((event: { data: unknown }) => void) | null,
      };
    },
    registerProcessor: (name: string, ctor: new () => any) => {
      registered = { name, ctor };
    },
  };
  runInContext(
    readFileSync(new URL('../public/voice-capture-worklet.js', import.meta.url), 'utf8'),
    createContext(sandbox),
  );
  if (!registered) throw new Error('Worklet protsessori ro‘yxatdan o‘tmadi');
  const { name, ctor } = registered as { name: string; ctor: new () => any };
  const processor = new ctor();
  return { name, processor, messages };
}

function speechFrame() {
  const frame = new Float32Array(FRAME_SAMPLES);
  for (let index = 0; index < frame.length; index++)
    frame[index] = 0.3 * Math.sin(index * 0.05) + 0.02 * Math.sin(index * 1.7);
  return frame;
}

// AudioWorklet kirishni 128 namunalik bloklar bilan beradi.
function feed(processor: any, frame: Float32Array) {
  for (let offset = 0; offset < frame.length; offset += 128)
    processor.process([[frame.subarray(offset, offset + 128)]]);
}

describe('Mikrofon worklet', () => {
  it('voice-capture nomi bilan ro‘yxatdan o‘tadi', () => {
    expect(loadProcessor(48_000).name).toBe('voice-capture');
  });

  it('PCM va RMS eski hisob bilan bir xil chiqadi', () => {
    const { processor, messages } = loadProcessor(48_000);
    const frame = speechFrame();
    feed(processor, frame);

    expect(messages).toHaveLength(1);
    const expected = originalResample(frame, 48_000);
    expect(new Uint8Array(messages[0].pcm)).toEqual(expected);
    let sum = 0;
    for (const sample of frame) sum += sample * sample;
    expect(messages[0].rms).toBeCloseTo(Math.sqrt(sum / frame.length), 12);
  });

  it('har 4096 namunada bitta kadr beradi va buferni toza qayta ishlatadi', () => {
    const { processor, messages } = loadProcessor(48_000);
    const frame = speechFrame();
    feed(processor, frame);
    feed(processor, frame);

    expect(messages).toHaveLength(2);
    // Ikkinchi kadr birinchisining aynan o'zi — qoldiq namuna aralashmaydi.
    expect(new Uint8Array(messages[1].pcm)).toEqual(new Uint8Array(messages[0].pcm));
  });

  it('16 kHz kontekstda namunalarni qayta hisoblamaydi', () => {
    const { processor, messages } = loadProcessor(TARGET_SAMPLE_RATE);
    const frame = speechFrame();
    feed(processor, frame);

    expect(new Uint8Array(messages[0].pcm)).toEqual(originalResample(frame, TARGET_SAMPLE_RATE));
  });

  it('sukunatda RMS nolga yaqin bo‘ladi', () => {
    const { processor, messages } = loadProcessor(48_000);
    feed(processor, new Float32Array(FRAME_SAMPLES));

    expect(messages).toHaveLength(1);
    expect(messages[0].rms).toBe(0);
  });

  it('stop xabaridan keyin kadr yubormaydi', () => {
    const { processor, messages } = loadProcessor(48_000);
    processor.port.onmessage({ data: 'stop' });
    const alive = processor.process([[new Float32Array(128)]]);

    expect(alive).toBe(false);
    expect(messages).toHaveLength(0);
  });

  it('kirish bo‘sh kelsa ham oqim tirik qoladi', () => {
    const { processor, messages } = loadProcessor(48_000);

    expect(processor.process([[]])).toBe(true);
    expect(processor.process([])).toBe(true);
    expect(messages).toHaveLength(0);
  });
});
