import { describe, expect, it } from 'vitest';
import { AUTO_REFRESH_GAP_MS, shouldAutoRefresh } from '../topics/src/refresh-gate';

describe('avtomatik yangilash cheklovi', () => {
  it('yangi yangilanishdan keyin so‘rov yubormaydi (fokus + ko‘rinish + taymer)', () => {
    const last = 1_000_000;
    expect(shouldAutoRefresh(last, last + 10)).toBe(false);
    expect(shouldAutoRefresh(last, last + AUTO_REFRESH_GAP_MS - 1)).toBe(false);
  });
  it('oraliq o‘tgach yangilaydi', () => {
    const last = 1_000_000;
    expect(shouldAutoRefresh(last, last + AUTO_REFRESH_GAP_MS)).toBe(true);
  });
});
