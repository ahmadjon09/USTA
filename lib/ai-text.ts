import { z } from 'zod';

/** Field-level AI drafting. Shared by the browser and the API route. */
export const AI_TEXT_LIMITS = {
  short: 160,
  long: 900,
  draft: 2000,
  contextEntries: 12,
  contextValue: 300,
} as const;

export const aiTextRequestSchema = z.object({
  field: z.string().trim().min(1).max(80),
  mode: z.enum(['short', 'long']),
  draft: z.string().max(AI_TEXT_LIMITS.draft).optional(),
  context: z
    .record(z.string().max(40), z.string().max(AI_TEXT_LIMITS.contextValue))
    .refine((value) => Object.keys(value).length <= AI_TEXT_LIMITS.contextEntries, {
      message: 'Too many context entries',
    })
    .optional(),
});

export type AiTextRequest = z.infer<typeof aiTextRequestSchema>;

export interface AiTextResponse {
  text: string;
}

/** Trims model output and enforces the per-mode length cap. */
export function clampAiText(raw: string, mode: 'short' | 'long') {
  const cleaned = raw
    .replace(/^\s*```[a-z]*\s*|\s*```\s*$/gi, '')
    .replace(/^["“”«»']+|["“”«»']+$/g, '')
    .trim();
  const limit = AI_TEXT_LIMITS[mode];
  return cleaned.length > limit ? cleaned.slice(0, limit).trimEnd() : cleaned;
}
