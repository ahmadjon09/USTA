import { describe, expect, it } from 'vitest';
import { AI_TEXT_LIMITS, aiTextRequestSchema, clampAiText } from '@/lib/ai-text';

describe('AI field drafting', () => {
  it('accepts a short field request with context', () => {
    const parsed = aiTextRequestSchema.parse({
      field: 'Muammo',
      mode: 'long',
      draft: 'Ekran xira',
      context: { 'Qurilma nomi': 'Philips IntelliVue' },
    });
    expect(parsed.mode).toBe('long');
  });

  it('rejects unknown modes, oversized drafts and too many context entries', () => {
    expect(() => aiTextRequestSchema.parse({ field: 'x', mode: 'huge' })).toThrow();
    expect(() =>
      aiTextRequestSchema.parse({ field: 'x', mode: 'short', draft: 'a'.repeat(AI_TEXT_LIMITS.draft + 1) }),
    ).toThrow();
    const context = Object.fromEntries(
      Array.from({ length: AI_TEXT_LIMITS.contextEntries + 1 }, (_, i) => [`k${i}`, 'v']),
    );
    expect(() => aiTextRequestSchema.parse({ field: 'x', mode: 'short', context })).toThrow();
  });

  it('strips quotes and code fences and enforces the per-mode cap', () => {
    expect(clampAiText('```\n"Ekran xira"\n```', 'short')).toBe('Ekran xira');
    const long = 'a'.repeat(AI_TEXT_LIMITS.long + 50);
    expect(clampAiText(long, 'long').length).toBe(AI_TEXT_LIMITS.long);
    expect(clampAiText(long, 'short').length).toBe(AI_TEXT_LIMITS.short);
  });
});
