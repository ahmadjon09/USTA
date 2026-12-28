import type { VoiceResult, VoiceToolEvent } from './voice-assistant';

/**
 * Shared contract for the text-only voice fill pipeline.
 *
 * Audio never leaves the device: on-device ASR (web: TinyASR in a Worker;
 * mobile: TinyASR/Vosk native module) produces transcript text, and
 * only that text is streamed to the backend proxy (`POST /api/ai/fill`,
 * alias `/api/fill`), which forwards it to Gemini and streams field updates
 * back as SSE. This module is importable from the browser, the server and
 * (as a mirrored copy) the React Native app, so it must stay dependency-free.
 */

export const VOICE_FILL_PATH = '/api/ai/fill';
/** Public alias used by mobile builds that point at the deployed origin. */
export const VOICE_FILL_ALIAS_PATH = '/api/fill';
export const VOICE_TRANSCRIPT_MAX_CHARS = 2000;
/** Keep Gemini prompts small: only the tail of a long transcript is sent. */
export const VOICE_TRANSCRIPT_WINDOW_WORDS = 120;

export interface VoiceFillRequest {
  /** On-device transcript text (Uzbek, Latin script). Never audio/base64. */
  transcript: string;
  /** True while the user is still holding the button and speaking. */
  partial?: boolean;
  /** District already chosen in the open form, if any. */
  selectedDistrictId?: string | null;
}

export type VoiceFillStreamEvent =
  | {
      type: 'fields';
      /** Flat, ordered form events (district first, then the rest). */
      events: VoiceToolEvent[];
      needsReview: boolean;
      partial: boolean;
    }
  | { type: 'done'; needsReview: boolean }
  | { type: 'error'; code: string; message: string };

export type VoiceFillResult = VoiceResult;

/** Last N words of a transcript — bounds prompt tokens on long notes. */
export function slidingWindowWords(text: string, maxWords = VOICE_TRANSCRIPT_WINDOW_WORDS): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= maxWords ? text.trim() : words.slice(-maxWords).join(' ');
}

export function formatFillSse(event: VoiceFillStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Incremental SSE parser: feed decoded text chunks in, get complete events
 * out. Tolerates CRLF, comments, split lines and a trailing partial block
 * (flushed with `finish()`).
 */
export class FillSseParser {
  private buffer = '';

  push(chunk: string): VoiceFillStreamEvent[] {
    this.buffer += chunk;
    const events: VoiceFillStreamEvent[] = [];
    let boundary: number;
    while ((boundary = this.buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = this.buffer.slice(0, boundary);
      const separator = this.buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0] ?? '\n\n';
      this.buffer = this.buffer.slice(boundary + separator.length);
      const event = parseSseBlock(block);
      if (event) events.push(event);
    }
    return events;
  }

  finish(): VoiceFillStreamEvent[] {
    const rest = this.buffer;
    this.buffer = '';
    const event = parseSseBlock(rest);
    return event ? [event] : [];
  }
}

function parseSseBlock(block: string): VoiceFillStreamEvent | null {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('\n');
  if (!data) return null;
  try {
    const parsed = JSON.parse(data) as VoiceFillStreamEvent;
    return parsed && typeof parsed === 'object' && 'type' in parsed ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Merge a committed transcript prefix with the newest ASR window. Whisper
 * windows re-transcribe overlapping audio, so the window text usually starts
 * with (or overlaps) the tail of what was already committed; dropping that
 * overlap prevents duplicated words in the live transcript.
 */
export function mergeTranscript(committed: string, windowText: string): string {
  const head = committed.trim();
  const tail = windowText.trim();
  if (!head) return tail;
  if (!tail) return head;
  if (tail.startsWith(head)) return tail;
  if (head.endsWith(tail)) return head;
  const headWords = head.split(/\s+/);
  const tailWords = tail.split(/\s+/);
  const maxOverlap = Math.min(headWords.length, tailWords.length);
  for (let overlap = maxOverlap; overlap > 0; overlap--) {
    const headTail = headWords.slice(-overlap).join(' ').toLocaleLowerCase('uz');
    const tailHead = tailWords.slice(0, overlap).join(' ').toLocaleLowerCase('uz');
    if (headTail === tailHead) {
      return [...headWords, ...tailWords.slice(overlap)].join(' ');
    }
  }
  return `${head} ${tail}`;
}

/** True for payloads that look like smuggled audio rather than transcript text. */
export function looksLikeAudioPayload(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  // Gemini audio parts and friends have no business on a text-only endpoint,
  // whatever their size; a generic `data` string only counts when it is
  // long enough to be encoded audio rather than a word.
  const strongKeys = ['audio', 'inlineData', 'inline_data', 'base64', 'blob'];
  if (strongKeys.some((key) => key in record)) return true;
  return typeof record.data === 'string' && record.data.length > 256;
}
