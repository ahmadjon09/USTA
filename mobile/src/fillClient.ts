import { API_BASE_URL, APP_HEADERS, ApiError, authHeaders } from './api';
import {
  FillSseParser,
  VOICE_FILL_PATH,
  type VoiceFillRequest,
  type VoiceFillStreamEvent,
} from './voiceFill';

/**
 * Streams transcript text to the shared `/api/ai/fill` proxy over HTTPS and
 * delivers field updates as they arrive (XHR incremental reads — React
 * Native's fetch cannot stream response bodies reliably). Only text is
 * sent; aborting the returned handle cancels the request.
 */
export function streamVoiceFill(
  input: VoiceFillRequest,
  onEvent: (event: VoiceFillStreamEvent) => void,
): { cancel: () => void; done: Promise<void> } {
  let xhr: XMLHttpRequest | null = null;
  let cancelled = false;

  const done = (async () => {
    const headers = await authHeaders();
    if (cancelled) return;
    await new Promise<void>((resolve, reject) => {
      xhr = new XMLHttpRequest();
      const parser = new FillSseParser();
      let seen = 0;
      let settled = false;
      const fail = (error: Error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      const deliver = (events: VoiceFillStreamEvent[]) => {
        for (const event of events) {
          onEvent(event);
          if (event.type === 'error') fail(new ApiError(event.message, 502, event.code));
        }
      };
      xhr.open('POST', `${API_BASE_URL}${VOICE_FILL_PATH}`);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Cache-Control', 'no-store');
      for (const [name, value] of Object.entries(APP_HEADERS)) {
        xhr.setRequestHeader(name, value);
      }
      for (const [name, value] of Object.entries(headers)) {
        xhr.setRequestHeader(name, value);
      }
      xhr.onprogress = () => {
        const text = xhr?.responseText ?? '';
        if (text.length > seen) {
          const chunk = text.slice(seen);
          seen = text.length;
          try {
            deliver(parser.push(chunk));
          } catch (error) {
            fail(error instanceof Error ? error : new Error('AI javobini o‘qib bo‘lmadi.'));
          }
        }
      };
      xhr.onerror = () => fail(new ApiError('Server bilan aloqa yo‘q.', 0, 'NETWORK_ERROR'));
      xhr.onload = () => {
        if (xhr && xhr.status >= 400) {
          let message = 'AI javob bermadi. Qayta urinib ko‘ring.';
          let code: string | undefined;
          try {
            const payload = JSON.parse(xhr.responseText) as { error?: string; code?: string };
            message = payload.error ?? message;
            code = payload.code;
          } catch {
            /* Non-JSON error body (e.g. edge block page). */
          }
          fail(new ApiError(message, xhr.status, code));
          return;
        }
        try {
          deliver(parser.finish());
        } catch (error) {
          fail(error instanceof Error ? error : new Error('AI javobini o‘qib bo‘lmadi.'));
          return;
        }
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      xhr.onabort = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      xhr.send(JSON.stringify(input));
    });
  })();

  return {
    cancel: () => {
      cancelled = true;
      xhr?.abort();
    },
    done,
  };
}
