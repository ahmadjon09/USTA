import { describe, expect, it } from 'vitest';
import { formatAiText } from '@/lib/ai-text';

describe('assistant transcript formatting', () => {
  it('uppercases known abbreviations and writes them with dots', () => {
    expect(formatAiText('ttb va svp poliklinikada')).toBe('T.T.B. va S.V.P. poliklinikada.');
    expect(formatAiText('u.z.i., utt, ekg ham mchj')).toBe('U.Z.I., U.T.T., E.K.G. ham M.C.H.J.');
    expect(formatAiText('Oshp ga qarang')).toBe('O.S.H.P. ga qarang.');
  });

  it('adds sentence punctuation and cleans spacing without changing words', () => {
    expect(formatAiText('   bugun  3 ta  qurilma  qabul qilindi')).toBe(
      'Bugun 3 ta qurilma qabul qilindi.',
    );
    expect(formatAiText('ha, tuzatildi')).toBe('Ha, tuzatildi.');
    expect(formatAiText('Topshirildi.')).toBe('Topshirildi.');
    expect(formatAiText('')).toBe('');
  });
});
