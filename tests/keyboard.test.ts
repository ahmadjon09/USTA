import { describe, expect, it } from 'vitest';
import { isActivationKey } from '@/lib/keyboard';

describe('klaviatura faollashtirish', () => {
  it('Enter va Space harakatni boshlaydi', () => {
    expect(isActivationKey('Enter')).toBe(true);
    expect(isActivationKey(' ')).toBe(true);
  });
  it('boshqa klavishlar boshlamaydi', () => {
    expect(isActivationKey('Escape')).toBe(false);
    expect(isActivationKey('a')).toBe(false);
  });
});
