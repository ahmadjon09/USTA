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

/**
 * Streams one transcript (partial or final) to the text-only Gemini proxy
 * and invokes `onEvent` for every SSE field update as it arrives, so form
 * inputs fill live while the technician is still holding the button.
 * Only transcript text is sent — never audio.
 */
export async function streamVoiceFill(
  input: VoiceFillRequest,
  options: {
    onEvent: (event: VoiceFillStreamEvent) => void;
    signal?: AbortSignal;
    path?: string;
  },
): Promise<VoiceFillStreamEvent[]> {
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
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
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
  const deliver = (events: VoiceFillStreamEvent[]) => {
    for (const event of events) {
      collected.push(event);
      options.onEvent(event);
      if (event.type === 'error') throw new VoiceFillError(event.message, event.code);
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      deliver(parser.push(decoder.decode(value, { stream: true })));
    }
    deliver(parser.finish());
  } catch (error) {
    if (error instanceof VoiceFillError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new VoiceFillError('AI javobini o‘qib bo‘lmadi. Qayta urinib ko‘ring.', 'STREAM_ERROR');
  } finally {
    reader.releaseLock();
  }
  return collected;
}
