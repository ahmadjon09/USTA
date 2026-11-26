import { describe, expect, it } from 'vitest';
import { SpeechGate } from '@/lib/client/speech-gate';

const chunk = (value: number) => new Uint8Array([value]);

describe('SpeechGate', () => {
  it('does not forward silence or low-level room noise', () => {
    const gate = new SpeechGate();
    let sent = 0;
    for (let index = 0; index < 50; index++) {
      const result = gate.push(chunk(index), 0.002, index * 32, 32);
      sent += result.send.length;
      expect(result.end).toBe(false);
      expect(result.started).toBe(false);
    }
    expect(sent).toBe(0);
    expect(gate.isOpen).toBe(false);
  });

  it('requires sustained voice activity and rejects a short noisy transient despite the silence hold', () => {
    const gate = new SpeechGate({ minSpeechMs: 300, holdMs: 700, preRollChunks: 4 });
    const transient = gate.push(chunk(1), 0.2, 0, 32);
    expect(transient.send).toEqual([]);
    expect(transient.started).toBe(false);
    for (let index = 1; index < 35; index++) {
      const result = gate.push(chunk(index), 0.002, index * 32, 32);
      expect(result.send).toEqual([]);
      expect(result.started).toBe(false);
    }
    expect(gate.isOpen).toBe(false);
  });

  it('keeps a bounded pre-roll so the first syllable is not clipped', () => {
    const gate = new SpeechGate({ preRollChunks: 2, minSpeechMs: 40, threshold: 0.01 });
    gate.push(chunk(1), 0, 0, 20);
    gate.push(chunk(2), 0, 20, 20);
    gate.push(chunk(3), 0, 40, 20);
    expect(gate.push(chunk(4), 0.2, 60, 20).started).toBe(false);
    const opened = gate.push(chunk(5), 0.2, 80, 20);
    expect(opened).toMatchObject({ started: true, end: false });
    expect(opened.send.map((item) => item[0])).toEqual([2, 3, 4, 5]);
    expect(gate.isOpen).toBe(true);
  });

  it('keeps the stream open through short pauses and ends it once after the hold period', () => {
    const gate = new SpeechGate({ minSpeechMs: 20, holdMs: 500 });
    expect(gate.push(chunk(1), 0.3, 0, 20).started).toBe(true);
    expect(gate.push(chunk(2), 0, 300, 20)).toMatchObject({ send: [chunk(2)], end: false });
    const closing = gate.push(chunk(3), 0, 800, 20);
    expect(closing).toMatchObject({ send: [], end: true, started: false });
    expect(gate.push(chunk(4), 0, 900, 20).end).toBe(false);
    expect(gate.isOpen).toBe(false);
  });

  it('reopens on sustained speech after closing with a fresh pre-roll', () => {
    const gate = new SpeechGate({ holdMs: 100, minSpeechMs: 20, preRollChunks: 2 });
    expect(gate.push(chunk(1), 0.3, 0, 20).started).toBe(true);
    expect(gate.push(chunk(2), 0, 200, 20).end).toBe(true);
    gate.push(chunk(3), 0, 220, 20);
    gate.push(chunk(4), 0, 240, 20);
    const reopened = gate.push(chunk(5), 0.4, 260, 20);
    expect(reopened.started).toBe(true);
    expect(reopened.send.map((item) => item[0])).toEqual([3, 4, 5]);
  });

  it('resets all buffered and open speech state when half-duplex closes the mic', () => {
    const gate = new SpeechGate({ minSpeechMs: 20 });
    gate.push(chunk(1), 0.3, 0, 20);
    gate.reset();
    expect(gate.isOpen).toBe(false);
    expect(gate.push(chunk(2), 0, 100, 20)).toEqual({ send: [], end: false, started: false });
  });
});
