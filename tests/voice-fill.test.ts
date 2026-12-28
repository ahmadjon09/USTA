import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamFillFromTranscript } from '@/lib/server/voice-fill';
import { streamVoiceFill } from '@/lib/client/voice-fill-stream';
import { salvagePartialExtraction } from '@/lib/server/voice-assistant';
import type { Repository } from '@/lib/server/repository';
import {
  FillSseParser,
  formatFillSse,
  mergeTranscript,
  slidingWindowWords,
} from '@/lib/voice-fill';
import { frameRms, resampleTo16k } from '@/lib/voice-asr';

function repository(enabled = true) {
  return {
    getWorkspace: vi.fn(async () => ({ voiceAssistantEnabled: enabled })),
    organizationDirectory: vi.fn(async () => ({
      districts: [{ id: 'pop-tumani', name: 'Pop tumani' }],
      institutions: [
        { id: 'NAM-156', districtId: 'pop-tumani', name: 'Pop tuman 22-son oilaviy poliklinika' },
      ],
      saved: [],
    })),
  } as unknown as Repository;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function geminiSse(chunks: string[]) {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  const call = vi.fn(async (_url: string, _options: RequestInit) => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const text of chunks) {
          const payload = JSON.stringify({
            candidates: [{ content: { parts: [{ text }] } }],
          });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        }
        controller.close();
      },
    });
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  vi.stubGlobal('fetch', call);
  return call;
}

function fillRequest(body: unknown, type = 'application/json') {
  return new Request('https://xolt.uz/api/ai/fill', {
    method: 'POST',
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('streaming text fill proxy', () => {
  it('streams Gemini text chunks as live field events and a done event', async () => {
    const fetch = geminiSse([
      '{"name": "EKG apparati", ',
      '"district": "Pop tumani", ',
      '"organizationName": "Pop tumani 22 o.p."}',
    ]);
    const response = await streamFillFromTranscript(
      repository(),
      'workspace-a',
      fillRequest({ transcript: 'EKG apparati, Pop tumani 22 o.p.', partial: true }),
    );
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    const events = new FillSseParser().push(text);
    const fieldEvents = events.filter((event) => event.type === 'fields');
    expect(fieldEvents.length).toBeGreaterThanOrEqual(2);
    const final = fieldEvents[fieldEvents.length - 1];
    expect(final).toMatchObject({
      type: 'fields',
      events: [
        { field: 'tuman', optionId: 'pop-tumani', resetOrganization: true },
        { field: 'organizationName', value: 'Pop tuman 22-son oilaviy poliklinika' },
        { field: 'name', value: 'EKG apparati' },
      ],
    });
    // Live (pre-final) updates carry the request's partial flag.
    expect(fieldEvents[0]).toMatchObject({ type: 'fields', partial: true });
    expect(events[events.length - 1]).toEqual({ type: 'done', needsReview: false });
    const [url, options] = fetch.mock.calls[0];
    expect(url).toContain(':streamGenerateContent?alt=sse');
    const body = JSON.parse(String(options.body));
    expect(body.contents[0].parts[0].text).toContain('EKG apparati, Pop tumani 22 o.p.');
    expect(body.contents[0].parts[0]).not.toHaveProperty('inlineData');
  });

  it('rejects audio payloads, empty transcripts and disabled workspaces', async () => {
    const fetch = geminiSse(['{}']);
    await expect(
      streamFillFromTranscript(
        repository(),
        'workspace-a',
        fillRequest({ transcript: 'x'.repeat(300), inlineData: 'AAAA' }),
      ),
    ).rejects.toMatchObject({ status: 400, code: 'TEXT_ONLY' });
    await expect(
      streamFillFromTranscript(
        repository(),
        'workspace-a',
        fillRequest({ transcript: 'salom' }, 'audio/webm'),
      ),
    ).rejects.toMatchObject({ status: 415, code: 'TEXT_ONLY' });
    await expect(
      streamFillFromTranscript(repository(), 'workspace-a', fillRequest({ transcript: '  ' })),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      streamFillFromTranscript(repository(false), 'workspace-a', fillRequest({ transcript: 'EKG' })),
    ).rejects.toMatchObject({ status: 403, code: 'VOICE_ASSISTANT_DISABLED' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('partial JSON salvage', () => {
  it('keeps only complete pairs and ignores unknown keys', () => {
    expect(salvagePartialExtraction('{"name": "EKG app')).toEqual({});
    expect(salvagePartialExtraction('{"name": "EKG apparati", "pho')).toEqual({
      name: 'EKG apparati',
    });
    expect(
      salvagePartialExtraction('{"photoId": "x", "accessories": ["Kabel", "Qog‘oz"]}'),
    ).toEqual({ accessories: ['Kabel', 'Qog‘oz'] });
  });
});

describe('shared transcript helpers', () => {
  it('bounds the prompt to the last words', () => {
    const long = Array.from({ length: 200 }, (_, i) => `soz${i}`).join(' ');
    expect(slidingWindowWords(long, 5)).toBe('soz195 soz196 soz197 soz198 soz199');
  });

  it('merges overlapping ASR windows without duplicating words', () => {
    expect(mergeTranscript('EKG apparati', 'apparati buzilgan')).toBe('EKG apparati buzilgan');
    expect(mergeTranscript('EKG apparati buzilgan', 'EKG apparati buzilgan')).toBe(
      'EKG apparati buzilgan',
    );
    expect(mergeTranscript('', 'salom')).toBe('salom');
  });

  it('round-trips SSE events through the incremental parser', () => {
    const parser = new FillSseParser();
    const wire = formatFillSse({ type: 'done', needsReview: true });
    expect(parser.push(wire.slice(0, 10))).toEqual([]);
    expect(parser.push(wire.slice(10))).toEqual([{ type: 'done', needsReview: true }]);
  });

  it('accepts CRLF boundaries even when a chunk splits the separator', () => {
    const parser = new FillSseParser();
    const event = { type: 'done', needsReview: false } as const;
    const wire = `event: done\r\ndata: ${JSON.stringify(event)}\r\n\r\n`;
    expect(parser.push(wire.slice(0, -3))).toEqual([]);
    expect(parser.push(wire.slice(-3))).toEqual([event]);
  });
});

describe('voice fill stream cancellation', () => {
  it('cancels a pending response reader when the request is aborted', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start() {},
      cancel,
    });
    const fetch = vi.fn(async () => new Response(stream));
    vi.stubGlobal('fetch', fetch);
    const pending = streamVoiceFill(
      { transcript: 'salom' },
      { signal: controller.signal, onEvent: () => {} },
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('stops delivering a chunk as soon as its callback supersedes the request', async () => {
    const controller = new AbortController();
    const event = { type: 'done', needsReview: false } as const;
    const wire = `${formatFillSse(event)}${formatFillSse(event)}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(wire, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const received: unknown[] = [];
    const pending = streamVoiceFill(
      { transcript: 'salom' },
      {
        signal: controller.signal,
        onEvent: (next) => {
          received.push(next);
          controller.abort();
        },
      },
    );
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(received).toHaveLength(1);
  });
});

describe('on-device audio helpers', () => {
  it('measures RMS and resamples to 16 kHz', () => {
    expect(frameRms(new Float32Array([0.3, 0.4]))).toBeCloseTo(Math.sqrt(0.125));
    expect(resampleTo16k(new Float32Array(48000), 48000).length).toBe(16000);
    expect(resampleTo16k(new Float32Array(8000), 8000).length).toBe(16000);
  });
});
