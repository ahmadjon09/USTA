import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword, DUMMY_PASSWORD_HASH } from '@/lib/server/password';

// PBKDF2 replaces bcrypt so login fits the Workers Free CPU budget; these tests
// pin the stored format so existing hashes stay verifiable.
describe('password hashing (PBKDF2-SHA256)', () => {
  it('stores a versioned, salt-per-hash string', async () => {
    const a = await hashPassword('XoltDemo2026!');
    const b = await hashPassword('XoltDemo2026!');
    expect(a).toMatch(/^pbkdf2-sha256\$\d+\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const stored = await hashPassword('XoltDemo2026!');
    expect(await verifyPassword('XoltDemo2026!', stored)).toBe(true);
    expect(await verifyPassword('XoltDemo2026', stored)).toBe(false);
    expect(await verifyPassword('', stored)).toBe(false);
  });

  it('rejects malformed, truncated and legacy bcrypt hashes without throwing', async () => {
    for (const bad of [
      '',
      'not-a-hash',
      'pbkdf2-sha256$100000$onlythree',
      '$2b$12$yqCwJM41lP9ZGwwzP0CN2upj6MIOJQkUsAX1YgWaQst2YPWkxXO0y',
      'pbkdf2-sha256$1$BwcHBwcHBwcHBwcHBwcHBw$-1nYL2T5lAjgB_tkYyEn47qTH2--Jy0Dahx7reCOPVs',
    ])
      expect(await verifyPassword('XoltDemo2026!', bad)).toBe(false);
  });

  it('keeps the timing-equalisation dummy hash valid and unmatched', async () => {
    expect(DUMMY_PASSWORD_HASH).toMatch(/^pbkdf2-sha256\$/);
    expect(await verifyPassword('XoltDemo2026!', DUMMY_PASSWORD_HASH)).toBe(false);
    expect(await verifyPassword('xolt-dummy-password', DUMMY_PASSWORD_HASH)).toBe(true);
  });
});
