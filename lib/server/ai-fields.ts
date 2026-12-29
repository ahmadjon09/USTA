import 'server-only';
import { z } from 'zod';
import {
  AI_DESCRIPTION_MAX,
  AI_MODEL_MAX,
  AI_STATUSES,
  emptyToNull,
  sanitizeAiText,
  type EquipmentAiDraft,
} from '@/lib/ai-fields';

/**
 * Server-side validation of the AI/MCP fields.
 *
 * The MCP tool input, the length the database accepts and the value written to
 * D1 all pass through here, so a tool call cannot store a row the schema would
 * reject and cannot smuggle markup into a field the UI renders.
 */

/** A tool may not send more than this before sanitizing; keeps CPU bounded. */
const AI_RAW_MAX = 8000;

const aiText = (max: number, label: string) =>
  z
    .string()
    .max(AI_RAW_MAX, `${label} juda uzun`)
    .transform(sanitizeAiText)
    .refine((value) => value.length === 0 || value.length >= 2, `${label} kamida 2 belgi`)
    .refine((value) => value.length <= max, `${label} ${max} belgidan oshmasin`);

export const aiModelSchema = aiText(AI_MODEL_MAX, 'Model nomi');
export const aiDescriptionSchema = aiText(AI_DESCRIPTION_MAX, 'Tavsif');
export const aiStatusSchema = z.enum(AI_STATUSES);

/**
 * One MCP draft. Both fields are optional individually, but at least one of them
 * has to carry text: an empty draft would mean "the model found nothing", which
 * is a no-op and is rejected instead of silently marking the row as a draft.
 */
export const aiDraftSchema = z
  .object({
    model_ai: aiModelSchema.nullish(),
    description_ai: aiDescriptionSchema.nullish(),
  })
  .strict()
  .refine(
    (value) => !!emptyToNull(value.model_ai) || !!emptyToNull(value.description_ai),
    'model_ai yoki description_ai dan kamida bittasi to‘ldirilsin',
  );

export function normalizeAiDraft(input: {
  model_ai?: string | null;
  description_ai?: string | null;
}): EquipmentAiDraft {
  return {
    modelAi: emptyToNull(input.model_ai),
    descriptionAi: emptyToNull(input.description_ai),
  };
}
