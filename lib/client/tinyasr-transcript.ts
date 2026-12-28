/**
 * tinyasr event stream → text.
 *
 * The on-device recognizer (`ahmadjon09/tinyasr`, WebAssembly) streams JSON
 * events while the user speaks instead of returning one string per window:
 *
 *   {"type":"commit","words":[{"text":"Salom,","start":0.5,"end":0.9}]}
 *     words the model will not change any more — append them
 *   {"type":"replace","words":[...]}
 *     (only with the paragraph model) rewrites the committed text of the session
 *   {"type":"partial","open":[...],"tail":[...]}
 *     the still-open words; they replace the previous partial
 *   {"type":"eou","at":3.1,"p":0.93}
 *     the end-of-turn head: at a pause, p > 0.5 means the speaker finished
 *
 * Keeping the merge here (not in the worker) makes it unit-testable and keeps
 * the worker down to moving bytes and JSON. `committed` is what the form fills
 * from — it never flickers — while `open` is only painted into the live
 * transcript the technician sees over the button.
 */

export interface TinyAsrWord {
  text: string;
  start?: number;
  end?: number;
  /** No space before this word (Khmer-style scripts; Uzbek always joins with spaces). */
  join?: boolean;
}

export type TinyAsrEvent =
  | { type: 'commit'; words?: TinyAsrWord[] }
  | { type: 'replace'; words?: TinyAsrWord[] }
  | { type: 'partial'; open?: TinyAsrWord[]; tail?: TinyAsrWord[] }
  | { type: 'eou'; at?: number; p?: number };

export interface TinyAsrTranscript {
  /** Words the model has finalized (appended in order). */
  committed: TinyAsrWord[];
  /** Still-open words of the current sentence. */
  open: TinyAsrWord[];
  /** Last end-of-turn probability reported at a pause, `null` if none yet. */
  eou: number | null;
}

export const EMPTY_TRANSCRIPT: TinyAsrTranscript = { committed: [], open: [], eou: null };

const isWord = (value: unknown): value is TinyAsrWord =>
  !!value && typeof value === 'object' && typeof (value as TinyAsrWord).text === 'string';

const words = (value: unknown): TinyAsrWord[] =>
  Array.isArray(value) ? value.filter(isWord) : [];

/** Joins words the way the model punctuates them (no space after `join`). */
export function wordsToText(list: readonly TinyAsrWord[]): string {
  let out = '';
  for (const word of list) {
    if (word.text === '\n' || word.text === '\n\n') {
      out = out.trimEnd() + word.text;
      continue;
    }
    const needsSpace = out.length > 0 && !word.join && !out.endsWith('\n');
    out += (needsSpace ? ' ' : '') + word.text;
  }
  return out.trim();
}

/** Applies one batch of worker events. Pure: returns a new state object. */
export function applyTinyAsrEvents(
  state: TinyAsrTranscript,
  events: readonly TinyAsrEvent[],
): TinyAsrTranscript {
  let next = state;
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'commit') {
      const added = words(event.words);
      if (added.length) next = { ...next, committed: [...next.committed, ...added], open: [] };
    } else if (event.type === 'replace') {
      next = { ...next, committed: words(event.words), open: [] };
    } else if (event.type === 'partial') {
      next = { ...next, open: [...words(event.open), ...words(event.tail)] };
    } else if (event.type === 'eou') {
      next = { ...next, eou: typeof event.p === 'number' ? event.p : next.eou };
    }
  }
  return next;
}

/** Everything heard so far, committed words first (live transcript). */
export function transcriptText(state: TinyAsrTranscript): string {
  return wordsToText([...state.committed, ...state.open]);
}

/** Only the words the model will not change any more (what forms fill from). */
export function stableText(state: TinyAsrTranscript): string {
  return wordsToText(state.committed);
}

/**
 * True when the model reported a finished thought (`p > 0.5`), i.e. the
 * speaker paused long enough that the sentence is over — the moment to run a
 * final extraction pass on the committed text.
 */
export function isEndOfTurn(state: TinyAsrTranscript): boolean {
  return state.eou !== null && state.eou > 0.5;
}
