import 'server-only';
import { assert } from './errors';
import type { Repository } from './repository';
import { aiTextRequestSchema, clampAiText, type AiTextResponse } from '@/lib/ai-text';
import {
  geminiHeaders,
  upstreamTimeoutMs,
  voiceFillModel,
  assertVoiceReady,
} from './voice-assistant';

const SYSTEM_PROMPT = [
  'Siz tibbiy qurilmalar servis markazi ilovasining yordamchisisiz.',
  'Berilgan maydon uchun o‘zbek tilida matn yozing (lotin yozuvida).',
  'Faqat maydon qiymatini qaytaring: sarlavha, izoh, tirnoq yoki qo‘shimcha so‘zlarsiz.',
  'Kontekstda bo‘lmagan faktlarni (seriya raqami, narx, sana, ism) o‘ylab topmang.',
  'Agar qoralama (draft) berilgan bo‘lsa, uni ma’nosini saqlab aniqroq qilib yozing.',
].join(' ');

function modeInstruction(mode: 'short' | 'long') {
  return mode === 'long'
    ? 'Javob 3–5 qisqa jumla bo‘lsin: muammo, aniqlangan sabab va keyingi qadam.'
    : 'Javob bitta qisqa jumla yoki ibora bo‘lsin (maksimum 120 belgi).';
}

/** One-shot text drafting for a single form field, gated like voice fill. */
export async function draftFieldText(
  repo: Repository,
  workspaceId: string,
  body: unknown,
): Promise<AiTextResponse> {
  const workspace = await repo.getWorkspace(workspaceId);
  const apiKey = assertVoiceReady(workspace);
  const input = aiTextRequestSchema.parse(body);
  const context = Object.entries(input.context ?? {})
    .filter(([, value]) => value.trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');
  const prompt = [
    `Maydon: ${input.field}`,
    modeInstruction(input.mode),
    context ? `Kontekst (formadagi boshqa maydonlar):\n${context}` : 'Kontekst: yo‘q',
    input.draft?.trim() ? `Joriy qoralama: ${input.draft.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const upstream = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${voiceFillModel()}:generateContent`,
    {
      method: 'POST',
      headers: geminiHeaders(apiKey),
      signal: AbortSignal.timeout(upstreamTimeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          topP: 0.9,
          maxOutputTokens: input.mode === 'long' ? 400 : 120,
        },
      }),
    },
  ).catch(() => null);
  assert(
    upstream,
    503,
    'AI javob bermadi. Internetni tekshirib, qayta urinib ko‘ring.',
    'GEMINI_UNAVAILABLE',
  );
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => {});
    assert(
      upstream.status !== 429,
      429,
      'AI so‘rovlar limiti. Bir oz kutib qayta urinib ko‘ring.',
      'GEMINI_RATE_LIMIT',
    );
    assert(false, 502, 'AI so‘rovi bajarilmadi.', 'GEMINI_REQUEST_FAILED');
  }
  const data = (await upstream.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;
  const raw = data?.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
  const text = clampAiText(raw, input.mode);
  assert(text, 502, 'AI bo‘sh javob qaytardi. Qayta urinib ko‘ring.', 'GEMINI_INVALID_RESPONSE');
  return { text };
}
