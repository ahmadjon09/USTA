import {
  FillSseParser,
  VOICE_FILL_PATH,
  type VoiceFillRequest,
  type VoiceFillStreamEvent,
} from '@/lib/voice-fill';
import { errorMessage } from './api';

export class VoiceFillError extends Error {
  constructor(
    message: string,
    public code?: string,
    public status?: number,
  ) {
    super(message);
    this.name = 'VoiceFillError';
  }
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError')
  );
}

function abortError(): DOMException {
  return new DOMException('The voice fill request was cancelled.', 'AbortError');
}

/**
 * Streams one transcript (partial or final) to the text-only Gemini proxy and
 * invokes `onEvent` for every SSE field update as it arrives. Only transcript
 * text is sent — never audio.
 *
 * Aborting also cancels the response reader. fetch's signal alone is not enough
 * for every browser/mock stream: without cancelling the reader, a superseded
 * partial request can remain pending and deliver stale fields.
 */
export async function streamVoiceFill(
  input: VoiceFillRequest,
  options: {
    onEvent: (event: VoiceFillStreamEvent) => void;
    signal?: AbortSignal;
    path?: string;
  },
): Promise<VoiceFillStreamEvent[]> {
  if (options.signal?.aborted) throw abortError();
  let response: Response;
  try {
    response = await fetch(options.path ?? VOICE_FILL_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify(input),
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error) || options.signal?.aborted) throw abortError();
    throw new VoiceFillError(errorMessage(error) || 'Server bilan aloqa yo‘q.', 'NETWORK_ERROR');
  }
  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
      code?: string;
    } | null;
    throw new VoiceFillError(
      payload?.error ?? 'AI javob bermadi. Qayta urinib ko‘ring.',
      payload?.code,
      response.status,
    );
  }

  const collected: VoiceFillStreamEvent[] = [];
  const parser = new FillSseParser();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const cancelReader = () => {
    void reader.cancel().catch(() => {});
  };
  options.signal?.addEventListener('abort', cancelReader, { once: true });
  const deliver = (events: VoiceFillStreamEvent[]) => {
    if (options.signal?.aborted) throw abortError();
    for (const event of events) {
      // A callback may itself supersede this request (or abort its controller).
      // Do not deliver the remaining events from the same SSE chunk afterward.
      if (options.signal?.aborted) throw abortError();
      collected.push(event);
      options.onEvent(event);
      if (event.type === 'error') throw new VoiceFillError(event.message, event.code);
    }
  };
  try {
    for (;;) {
      if (options.signal?.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (done) break;
      deliver(parser.push(decoder.decode(value, { stream: true })));
    }
    deliver(parser.finish());
  } catch (error) {
    if (error instanceof VoiceFillError) throw error;
    if (isAbortError(error) || options.signal?.aborted) throw abortError();
    throw new VoiceFillError('AI javobini o‘qib bo‘lmadi. Qayta urinib ko‘ring.', 'STREAM_ERROR');
  } finally {
    options.signal?.removeEventListener('abort', cancelReader);
    // The signal can also have fired between fetch resolving and installing the
    // listener; cancel explicitly in that case as well.
    if (options.signal?.aborted) cancelReader();
    try {
      reader.releaseLock();
    } catch {
      /* The stream was already cancelled/closed. */
    }
  }
  return collected;
}
