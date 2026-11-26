import { describe, expect, it } from 'vitest';
import { SpeechGate } from '@/lib/client/speech-gate';

const chunk = (value: number) => new Uint8Array([value]);

describe('SpeechGate', () => {
  it('does not forward silence or room noise', () => {
    const gate = new SpeechGate();
    let sent = 0;
    for (let index = 0; index < 50; index++) {
      const result = gate.push(chunk(index), 0.002, index * 85);
      sent += result.send.length;
      expect(result.end).toBe(false);
    }
    expect(sent).toBe(0);
    expect(gate.isOpen).toBe(false);
  });

  it('adds a pre-roll so the first syllable is not clipped', () => {
    const gate = new SpeechGate({ preRollChunks: 3 });
    for (let index = 0; index < 10; index++) gate.push(chunk(index), 0, index * 85);
    const first = gate.push(chunk(99), 0.2, 900);
    expect(first.send.map((item) => item[0])).toEqual([7, 8, 9, 99]);
    expect(gate.isOpen).toBe(true);
  });

  it('keeps streaming through short pauses and ends the stream once after the hold time', () => {
    const gate = new SpeechGate({ holdMs: 500 });
    gate.push(chunk(1), 0.3, 0);
    expect(gate.push(chunk(2), 0, 300).send).toHaveLength(1);
    const closing = gate.push(chunk(3), 0, 900);
    expect(closing).toEqual({ send: [], end: true });
    // Further silence does not repeat the end signal.
    expect(gate.push(chunk(4), 0, 1000).end).toBe(false);
    expect(gate.isOpen).toBe(false);
  });

  it('reopens on speech after closing, with a fresh pre-roll', () => {
    const gate = new SpeechGate({ holdMs: 100, preRollChunks: 2 });
    gate.push(chunk(1), 0.3, 0);
    gate.push(chunk(2), 0, 500); // closes
    gate.push(chunk(3), 0, 600);
    gate.push(chunk(4), 0, 700);
    const reopened = gate.push(chunk(5), 0.4, 800);
    expect(reopened.send.map((item) => item[0])).toEqual([3, 4, 5]);
  });

  it('treats a muted mic (rms 0) as silence and closes an open gate', () => {
    const gate = new SpeechGate({ holdMs: 0 });
    gate.push(chunk(1), 0.3, 0);
    expect(gate.push(chunk(2), 0, 10).end).toBe(true);
  });
});
