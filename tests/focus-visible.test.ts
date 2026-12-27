import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Klaviatura foydalanuvchisi fokusni ko‘rishi kerak (WCAG 2.4.7).
// outline: none faqat fokus halqasi bilan birga bo‘lsa ruxsat etiladi.
const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');

describe('fokus halqasi', () => {
  it('maydonlar (input/textarea/select) uchun fokus-visible halqasi bor', () => {
    expect(css).toMatch(/input:focus-visible,\s*textarea:focus-visible,\s*select:focus-visible\s*\{[^}]*outline: 2px solid/);
  });

  it('mavzu ro‘yxati elementi fokusda halqa ko‘rsatadi', () => {
    expect(css).toMatch(/\.tools-popover-item:focus-visible\s*\{[^}]*outline: 2px solid/);
  });

  it('hech bir fokusli element outline: none bilan qoldirilmaydi (ro‘yxat konteyneridan tashqari)', () => {
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /outline:\s*none/.test(m[2]));
    const bare = blocks.filter((m) => /(^|[\s,])(input|textarea|select|button|a)\b/.test(m[1]) && !/focus/.test(m[1]));
    expect(bare.map((m) => m[1].trim())).toEqual([]);
  });
});
