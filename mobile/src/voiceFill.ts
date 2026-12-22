/**
 * Mirrored copy of the shared web contract in `lib/voice-fill.ts` (repo root).
 * Keep the two in sync: same paths, same SSE event shapes, same windowing.
 * Only transcript text is ever sent to the backend — never audio.
 */

export const VOICE_FILL_PATH = '/api/ai/fill';
export const VOICE_TRANSCRIPT_MAX_CHARS = 2000;
export const VOICE_TRANSCRIPT_WINDOW_WORDS = 120;

export type VoiceField =
  | 'name'
  | 'serialNumber'
  | 'ownerName'
  | 'phone'
  | 'organizationName'
  | 'issue'
  | 'accessories';

export type VoiceToolEvent =
  | { field: VoiceField; value: string | string[] }
  | { field: 'tuman'; optionId: string; resetOrganization: boolean };

export interface VoiceFillRequest {
  transcript: string;
  partial?: boolean;
  selectedDistrictId?: string | null;
}

export type VoiceFillStreamEvent =
  | { type: 'fields'; events: VoiceToolEvent[]; needsReview: boolean; partial: boolean }
  | { type: 'done'; needsReview: boolean }
  | { type: 'error'; code: string; message: string };

export function slidingWindowWords(
  text: string,
  maxWords = VOICE_TRANSCRIPT_WINDOW_WORDS,
): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= maxWords ? text.trim() : words.slice(-maxWords).join(' ');
}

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
    if (
      headWords.slice(-overlap).join(' ').toLocaleLowerCase('uz') ===
      tailWords.slice(0, overlap).join(' ').toLocaleLowerCase('uz')
    ) {
      return [...headWords, ...tailWords.slice(overlap)].join(' ');
    }
  }
  return `${head} ${tail}`;
}

/** Incremental SSE parser (same algorithm as the web `FillSseParser`). */
export class FillSseParser {
  private buffer = '';

  push(chunk: string): VoiceFillStreamEvent[] {
    this.buffer += chunk;
    const events: VoiceFillStreamEvent[] = [];
    let boundary: number;
    while ((boundary = this.buffer.indexOf('\n\n')) >= 0) {
      const block = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);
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
