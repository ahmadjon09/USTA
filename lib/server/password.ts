import 'server-only';
import { runtimeEnv } from './env';

// PBKDF2-SHA256 via WebCrypto instead of bcrypt.
//
// Why: bcrypt (bcryptjs is a pure-JS implementation) costs 60-250 ms of CPU per
// hash on a Worker, which cannot fit in the Workers Free plan's 10 ms CPU per
// request. PBKDF2 runs in the platform's native crypto implementation, so the
// same protection costs a fraction of that.
//
// Stored format:  pbkdf2-sha256$<iterations>$<salt b64url>$<derived key b64url>
//
// Iteration count is configurable with the PASSWORD_ITERATIONS var. 100k is the
// recommended baseline; on Workers Free there is a documented trade-off (see
// docs/DEPLOYMENT.md): lower it to 25k-50k for the 10 ms CPU ceiling, or move
// to Workers Paid and keep 100k+.

const ALGORITHM = 'PBKDF2';
const HASH = 'SHA-256';
const PREFIX = 'pbkdf2-sha256';
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const DEFAULT_ITERATIONS = 100_000;
const MIN_ITERATIONS = 10_000;
const MAX_ITERATIONS = 1_000_000;

export function passwordIterations(): number {
  const raw = Number(runtimeEnv().PASSWORD_ITERATIONS ?? DEFAULT_ITERATIONS);
  if (!Number.isFinite(raw)) return DEFAULT_ITERATIONS;
  return Math.min(MAX_ITERATIONS, Math.max(MIN_ITERATIONS, Math.floor(raw)));
}

const encoder = new TextEncoder();
const toB64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

async function derive(password: string, salt: Uint8Array, iterations: number, bytes: number) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), ALGORITHM, false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: ALGORITHM, hash: HASH, salt: salt as unknown as BufferSource, iterations },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const iterations = passwordIterations();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const derived = await derive(password, salt, iterations, KEY_BYTES);
  return `${PREFIX}$${iterations}$${toB64url(salt)}$${toB64url(derived)}`;
}

/** Constant-time comparison; never throws on malformed input. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [prefix, iterationsRaw, saltRaw, hashRaw] = stored.split('$');
    if (prefix !== PREFIX || !saltRaw || !hashRaw) return false;
    const iterations = Number(iterationsRaw);
    if (!Number.isFinite(iterations) || iterations < MIN_ITERATIONS) return false;
    const expected = Buffer.from(hashRaw, 'base64url');
    const actual = await derive(
      password,
      new Uint8Array(Buffer.from(saltRaw, 'base64url')),
      iterations,
      expected.length,
    );
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
    return diff === 0;
  } catch {
    return false;
  }
}

/**
 * A syntactically valid hash used to equalise timing when the phone number does
 * not exist, so login responses do not reveal whether an account exists.
 */
export const DUMMY_PASSWORD_HASH =
  'pbkdf2-sha256$100000$BwcHBwcHBwcHBwcHBwcHBw$-1nYL2T5lAjgB_tkYyEn47qTH2--Jy0Dahx7reCOPVs';
