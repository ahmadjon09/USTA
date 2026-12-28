// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  TINYASR_HELPER_URL,
  TINYASR_LANGS,
  TINYASR_MODEL_URL,
  TINYASR_RAW_BASE,
  TINYASR_THREADED_WASM_URL,
  TINYASR_VAD_URL,
  TINYASR_WASM_URL,
  tinyasrLanguage,
} from '@/lib/client/tinyasr-store';
import {
  EMPTY_TRANSCRIPT,
  applyTinyAsrEvents,
  isEndOfTurn,
  stableText,
  transcriptText,
  wordsToText,
  type TinyAsrEvent,
} from '@/lib/client/tinyasr-transcript';
import { VOICE_MODEL_ORIGIN } from '@/lib/security-policy';

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const word = (text: string) => ({ text });

describe('tinyasr assets', () => {
  it('downloads every engine asset from the one host the CSP allows', () => {
    // The wasm module, the VAD and the model are fetched by the browser, so all
    // three must live on VOICE_MODEL_ORIGIN — anything else is a CSP failure at
    // the worst possible moment (the technician pressing the microphone).
    for (const url of [TINYASR_MODEL_URL, TINYASR_WASM_URL, TINYASR_VAD_URL]) {
      expect(new URL(url).origin).toBe(VOICE_MODEL_ORIGIN);
      expect(url.startsWith(`${TINYASR_RAW_BASE}/`)).toBe(true);
    }
    // The model path is unchanged since the settings download shipped: devices
    // that already hold it in the Cache API must not download it again.
    expect(TINYASR_MODEL_URL).toBe(`${TINYASR_RAW_BASE}/models/uz.tzf.gz`);
  });

  it('keeps the optional threaded engine pinned and its helper same-origin', () => {
    expect(TINYASR_THREADED_WASM_URL).toBe(`${TINYASR_RAW_BASE}/web/tinyasr-mt.wasm`);
    expect(new URL(TINYASR_THREADED_WASM_URL).origin).toBe(VOICE_MODEL_ORIGIN);
    expect(TINYASR_HELPER_URL.startsWith('/voice/')).toBe(true);
  });

  it('maps the script picked in Settings to a language of the model', () => {
    // The Uzbek model answers to uz-Latn, uz-Cyrl and uz-Latin-Russian only
    // (a session in any other code fails inside tinyasr_session_new).
    expect(tinyasrLanguage('latn')).toBe('uz-Latn');
    expect(tinyasrLanguage('cyrl')).toBe('uz-Cyrl');
    expect(tinyasrLanguage('mixed')).toBe('uz-Latin-Russian');
    expect(Object.values(TINYASR_LANGS)).toHaveLength(3);
  });

  it('keeps audio on the device: the client never posts samples anywhere', () => {
    // Only the worker owns the microphone bytes; the client's network surface
    // is the transcript proxy, not audio.
    const client = read('../lib/client/on-device-asr.ts');
    expect(client).not.toMatch(/fetch\(\s*['"`]/);
    expect(client).toContain("type: 'audio'");
  });
});

describe('tinyasr events → text', () => {
  it('joins words with spaces and respects punctuation', () => {
    expect(wordsToText([word('Salom,'), word('EKG'), word('apparati')])).toBe('Salom, EKG apparati');
    expect(wordsToText([])).toBe('');
  });

  it('appends committed words and drops the open ones', () => {
    const events: TinyAsrEvent[] = [
      { type: 'commit', words: [word('Salom,'), word('EKG')] },
      { type: 'partial', open: [word('apparati')], tail: [] },
    ];
    const state = applyTinyAsrEvents(EMPTY_TRANSCRIPT, events);
    expect(stableText(state)).toBe('Salom, EKG');
    expect(transcriptText(state)).toBe('Salom, EKG apparati');
  });

  it('replaces the previous partial instead of appending it', () => {
    let state = applyTinyAsrEvents(EMPTY_TRANSCRIPT, [{ type: 'partial', open: [word('Sa')] }]);
    state = applyTinyAsrEvents(state, [{ type: 'partial', open: [word('Salom')] }]);
    expect(transcriptText(state)).toBe('Salom');
    // A commit freezes the words and clears what was still open.
    state = applyTinyAsrEvents(state, [{ type: 'commit', words: [word('Salom')] }]);
    expect(state.open).toEqual([]);
    expect(stableText(state)).toBe('Salom');
  });

  it('follows a whole sentence: commits grow while the tail flickers', () => {
    // The stream a technician's sentence actually produces: the open words are
    // re-sent on every tick, and each finished word is committed exactly once.
    const stream: TinyAsrEvent[][] = [
      [{ type: 'partial', open: [word('Bugun')] }],
      [{ type: 'commit', words: [word('Bugun')] }, { type: 'partial', open: [word('keldi')] }],
      [{ type: 'commit', words: [word('keldi')] }, { type: 'partial', open: [word('yangi')] }],
      [{ type: 'partial', open: [word('yangi'), word('EKG')] }],
    ];
    let state = EMPTY_TRANSCRIPT;
    for (const events of stream) state = applyTinyAsrEvents(state, events);
    expect(stableText(state)).toBe('Bugun keldi');
    expect(transcriptText(state)).toBe('Bugun keldi yangi EKG');
  });

  it('reports the end of a thought from the end-of-turn head', () => {
    const pause = applyTinyAsrEvents(EMPTY_TRANSCRIPT, [{ type: 'eou', at: 3.1, p: 0.93 }]);
    expect(isEndOfTurn(pause)).toBe(true);
    const open = applyTinyAsrEvents(EMPTY_TRANSCRIPT, [{ type: 'eou', at: 3.1, p: 0.2 }]);
    expect(isEndOfTurn(open)).toBe(false);
    expect(isEndOfTurn(EMPTY_TRANSCRIPT)).toBe(false);
  });

  it('replaces the session text when the paragraph model rewrites it', () => {
    const state = applyTinyAsrEvents(
      applyTinyAsrEvents(EMPTY_TRANSCRIPT, [{ type: 'commit', words: [word('bir')] }]),
      [{ type: 'replace', words: [word('Bir.'), word('Ikki')] }],
    );
    expect(stableText(state)).toBe('Bir. Ikki');
  });

  it('ignores malformed events instead of throwing', () => {
    const state = applyTinyAsrEvents(EMPTY_TRANSCRIPT, [
      {} as TinyAsrEvent,
      { type: 'commit', words: 'nope' } as unknown as TinyAsrEvent,
      { type: 'partial', open: [{ noText: true } as unknown as { text: string }] },
    ]);
    expect(state).toEqual(EMPTY_TRANSCRIPT);
  });
});
