import { describe, expect, it } from 'vitest';
import {
  AI_DESCRIPTION_MAX,
  AI_MODEL_MAX,
  emptyToNull,
  hasAiDraft,
  isAiPending,
  sanitizeAiText,
} from '@/lib/ai-fields';
import { aiDraftSchema, aiModelSchema, normalizeAiDraft } from '@/lib/server/ai-fields';

describe('AI field sanitization', () => {
  it('strips markup instead of storing it', () => {
    const value = sanitizeAiText('<b>iPhone</b> <img src=x onerror=alert(1)> 13 Pro');
    expect(value).not.toContain('<');
    expect(value).not.toContain('>');
    expect(value).toContain('iPhone');
    expect(value).toContain('13 Pro');
  });

  it('collapses whitespace and control characters into one line', () => {
    expect(sanitizeAiText('  Mindray\n\nDP-10\t\tULTRA   ')).toBe('Mindray DP-10 ULTRA');
    expect(sanitizeAiText('a\u0000b\u001fc')).toBe('a b c');
  });

  it('drops zero-width and bidi characters that could reorder a row', () => {
    expect(sanitizeAiText('Sams\u200bung\u202e 5')).toBe('Samsung 5');
  });

  it('treats empty and whitespace-only values as NULL', () => {
    expect(emptyToNull('   ')).toBeNull();
    expect(emptyToNull(null)).toBeNull();
    expect(emptyToNull('<p></p>')).toBeNull();
    expect(emptyToNull(' Lenovo ')).toBe('Lenovo');
  });
});

describe('AI field validation', () => {
  it('accepts a model name at the limit and rejects one over it', () => {
    expect(aiModelSchema.safeParse('M'.repeat(AI_MODEL_MAX)).success).toBe(true);
    const tooLong = aiModelSchema.safeParse('M'.repeat(AI_MODEL_MAX + 1));
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) expect(tooLong.error.issues[0].message).toContain(String(AI_MODEL_MAX));
  });

  it('measures the sanitized value, not the raw markup', () => {
    const padded = '<b>' + 'A'.repeat(AI_MODEL_MAX) + '</b>';
    expect(aiModelSchema.safeParse(padded).success).toBe(true);
  });

  it('refuses a draft with no text at all', () => {
    const empty = aiDraftSchema.safeParse({ model_ai: '  ', description_ai: '<b></b>' });
    expect(empty.success).toBe(false);
    const one = aiDraftSchema.safeParse({ model_ai: 'HP LaserJet P1102' });
    expect(one.success).toBe(true);
  });

  it('normalizes snake_case input into the stored camelCase draft', () => {
    const parsed = aiDraftSchema.parse({ model_ai: ' <b>Canon</b> MF3010 ', description_ai: '' });
    expect(normalizeAiDraft(parsed)).toEqual({ modelAi: 'Canon MF3010', descriptionAi: null });
  });

  it('rejects unknown keys so a tool cannot smuggle a real field', () => {
    const parsed = aiDraftSchema.safeParse({ model_ai: 'iPhone 11', name: 'overwritten' });
    expect(parsed.success).toBe(false);
  });

  it('enforces the description limit', () => {
    const tooLong = aiDraftSchema.safeParse({ description_ai: 'd'.repeat(AI_DESCRIPTION_MAX + 1) });
    expect(tooLong.success).toBe(false);
  });
});

describe('AI card visibility', () => {
  it('shows the card only when a draft has text', () => {
    expect(hasAiDraft({ modelAi: null, descriptionAi: '' })).toBe(false);
    expect(hasAiDraft({ modelAi: 'Nokia 3310' })).toBe(true);
    expect(hasAiDraft({ descriptionAi: 'Ekran yorilib ketgan' })).toBe(true);
  });

  it('highlights only drafts that still need a decision', () => {
    expect(isAiPending({ aiStatus: 'draft' })).toBe(true);
    expect(isAiPending({ aiStatus: 'approved' })).toBe(false);
    expect(isAiPending({})).toBe(false);
  });
});
