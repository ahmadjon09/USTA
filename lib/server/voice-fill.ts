import 'server-only';
import { z } from 'zod';
import { indexOrganizationDirectory } from '@/lib/organization-directory';
import {
  VOICE_TRANSCRIPT_MAX_CHARS,
  formatFillSse,
  looksLikeAudioPayload,
  slidingWindowWords,
  type VoiceFillRequest,
  type VoiceFillStreamEvent,
} from '@/lib/voice-fill';
import { assert } from './errors';
import { runtimeEnv } from './env';
import type { Repository } from './repository';
import { readBounded } from './security';
import {
  fillGenerationConfig,
  geminiHeaders,
  resolveFields,
  salvagePartialExtraction,
  transcriptContents,
  transcriptSystemPrompt,
  upstreamTimeoutMs,
  voiceFillModel,
  type Extraction,
} from './voice-assistant';

const fillRequestSchema = z
  .object({
    transcript: z.string().trim().min(1).max(VOICE_TRANSCRIPT_MAX_CHARS),
    partial: z.boolean().optional(),
    selectedDistrictId: z.string().trim().max(64).nullable().optional(),
  })
  .passthrough();

const streamChunkSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(z.object({ text: z.string().optional(), thought: z.boolean().optional() }))
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

/**
 * Streaming text → fields proxy shared by web and mobile.
 *
 * The client sends only on-device transcript text (see `lib/voice-fill.ts`);
 * audio payloads are rejected outright. Gemini is called with
 * `streamGenerateContent?alt=sse`; each upstream chunk is folded into the
 * accumulated JSON object, complete key/value pairs are salvaged and resolved
 * against the local directory, and the resulting form events are streamed to
 * the client as SSE `fields` events — so inputs fill in while the user is
 * still speaking. A final `done` event closes the stream.
 */
export async function streamFillFromTranscript(
  repo: Repository,
  workspaceId: string,
  request: Request,
): Promise<Response> {
  const workspace = await repo.getWorkspace(workspaceId);
  assert(
    workspace.voiceAssistantEnabled,
    403,
    'Ovozli AI yordamchi o‘chirilgan.',
    'VOICE_ASSISTANT_DISABLED',
  );
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  assert(type === 'application/json', 415, 'Faqat JSON matn (transkript) qabul qilinadi.', 'TEXT_ONLY');
  const rawBytes = await readBounded(request, 16 * 1024);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(rawBytes));
  } catch {
    assert(false, 400, 'So‘rov JSON sifatida o‘qib bo‘lmadi.', 'INVALID_JSON');
  }
  assert(!looksLikeAudioPayload(raw), 400, 'Ovoz fayli qabul qilinmaydi. Faqat transkript matni yuboring.', 'TEXT_ONLY');
  const parsedBody = fillRequestSchema.safeParse(raw);
  assert(parsedBody.success, 400, 'Transkript matni kerak.', 'TRANSCRIPT_EMPTY');
  const input = parsedBody.data as VoiceFillRequest;
  const transcript = slidingWindowWords(input.transcript);
  assert(transcript, 400, 'Matn bo‘sh. Mikrofonni bosib turib qayta gapiring.', 'TRANSCRIPT_EMPTY');
  const partial = input.partial === true;

  const apiKey = runtimeEnv().GEMINI_API_KEY?.trim();
  assert(
    apiKey,
    503,
    'Ovozli AI ulanmagan. Administrator GEMINI_API_KEY sozlamasini tekshirsin.',
    'GEMINI_NOT_CONFIGURED',
  );

  const directory = await repo.organizationDirectory(workspaceId);
  const directoryIndex = indexOrganizationDirectory(directory);
  const selectedDistrict =
    input.selectedDistrictId &&
    directory.districts.some(({ id }) => id === input.selectedDistrictId)
      ? input.selectedDistrictId
      : null;

  const upstream = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${voiceFillModel()}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: geminiHeaders(apiKey),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(upstreamTimeoutMs)]),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: transcriptSystemPrompt(directory.districts.map(({ name }) => name)) }],
        },
        contents: transcriptContents(transcript),
        generationConfig: fillGenerationConfig(),
      }),
    },
  ).catch(() => null);
  assert(
    upstream?.ok && upstream.body,
    upstream?.status === 429 ? 429 : 502,
    upstream?.status === 429
      ? 'AI so‘rov limiti tugadi. Birozdan keyin qayta urinib ko‘ring.'
      : 'Gemini matnni qabul qilmadi. Qayta urinib ko‘ring.',
    upstream?.status === 429 ? 'GEMINI_RATE_LIMIT' : 'GEMINI_REQUEST_FAILED',
  );

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let accumulated = '';
  let lastSentKey = '';
  let needsReview = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: VoiceFillStreamEvent) =>
        controller.enqueue(encoder.encode(formatFillSse(event)));
      const emitSalvaged = (force = false) => {
        const extraction: Extraction = salvagePartialExtraction(accumulated);
        const resolved = resolveFields(extraction, directory, directoryIndex, selectedDistrict);
        needsReview = resolved.needsReview;
        const key = JSON.stringify(resolved.events);
        if (!force && (key === lastSentKey || resolved.events.length === 0)) return;
        lastSentKey = key;
        send({ type: 'fields', events: resolved.events, needsReview, partial });
      };
      try {
        const reader = upstream.body!.getReader();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary: number;
          while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
            const block = buffer.slice(0, boundary);
            const separator = buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0] ?? '\n\n';
            buffer = buffer.slice(boundary + separator.length);
            for (const line of block.split(/\r?\n/)) {
              if (!line.startsWith('data:')) continue;
              const chunk = streamChunkSchema.safeParse(
                safeJson(line.slice(5).trim()),
              );
              if (!chunk.success) continue;
              for (const candidate of chunk.data.candidates ?? []) {
                for (const part of candidate.content?.parts ?? []) {
                  if (part.text && !part.thought) accumulated += part.text;
                }
              }
            }
            emitSalvaged();
          }
        }
        // Final flush: prefer a strict parse, fall back to salvaged pairs.
        let finalExtraction: Extraction = salvagePartialExtraction(accumulated);
        try {
          const strict = JSON.parse(accumulated) as Extraction;
          if (strict && typeof strict === 'object') finalExtraction = strict;
        } catch {
          /* Salvaged pairs are the live view already sent. */
        }
        const resolved = resolveFields(
          finalExtraction,
          directory,
          directoryIndex,
          selectedDistrict,
        );
        needsReview = resolved.needsReview;
        // `done` closes this HTTP response; it does not make a partial
        // transcript final. Preserve the request's flag so a newer partial can
        // still replace fields while the technician continues speaking.
        send({ type: 'fields', events: resolved.events, needsReview, partial });
        send({ type: 'done', needsReview });
      } catch (error) {
        if (request.signal.aborted) {
          // The client moved on to a newer partial; close quietly.
        } else {
          send({
            type: 'error',
            code: 'GEMINI_STREAM_FAILED',
            message:
              error instanceof Error && error.name === 'TimeoutError'
                ? 'AI javobi vaqtida kelmadi. Qayta urinib ko‘ring.'
                : 'Gemini javobini o‘qib bo‘lmadi. Qayta urinib ko‘ring.',
          });
        }
      } finally {
        controller.close();
      }
    },
    cancel() {
      upstream.body?.cancel().catch(() => {});
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
