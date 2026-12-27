import { describe, expect, it } from 'vitest';
import { menuPosition } from '../topics/src/message-menu';

describe('xabar menyusi joylashuvi', () => {
  const viewport = { width: 360, height: 800 };
  it('kursor yonida ochiladi', () => {
    expect(menuPosition(100, 200, 3, viewport)).toEqual({ left: 100, top: 200 });
  });
  it('o‘ng chetdan chiqmaydi', () => {
    expect(menuPosition(350, 200, 3, viewport).left).toBeLessThanOrEqual(360 - 240 - 8);
  });
  it('pastki chetdan chiqmaydi', () => {
    const { top } = menuPosition(100, 790, 3, viewport);
    expect(top + 3 * 44 + 16).toBeLessThanOrEqual(800);
  });
});
