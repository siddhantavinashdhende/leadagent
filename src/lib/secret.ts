import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './env';
import { getState, setState } from './repo/settings';

// Server-side signing for links that leave the app (unsubscribe links).
// Uses AUTH_SECRET when set, otherwise a random key stored in the database.

function signingKey(): string {
  const fromEnv = config.authSecret();
  if (fromEnv) return fromEnv;
  let stored = getState<string | null>('link_secret', null);
  if (!stored) {
    stored = randomBytes(32).toString('hex');
    setState('link_secret', stored);
  }
  return stored;
}

function hmac(value: string): string {
  return createHmac('sha256', signingKey()).update(value).digest('base64url').slice(0, 32);
}

export function signValue(value: string): string {
  return `${Buffer.from(value, 'utf8').toString('base64url')}.${hmac(value)}`;
}

export function verifySignedValue(token: string): string | null {
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  let value: string;
  try {
    value = Buffer.from(encoded, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const expected = Buffer.from(hmac(value));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return value;
}
