import { createHash, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { config } from './env';
import { SESSION_COOKIE, SESSION_TTL_SECONDS, createSessionToken, verifySessionToken } from './session';

export async function isAuthenticated(): Promise<boolean> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}

/** Call at the top of every protected page and Server Action. */
export async function requireAuth(): Promise<void> {
  if (!(await isAuthenticated())) redirect('/login');
}

export function passwordMatches(input: string): boolean {
  const expected = config.adminPassword();
  if (!expected) return false;
  const a = createHash('sha256').update(input).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function startSession(): Promise<boolean> {
  const token = await createSessionToken();
  if (!token) return false;
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.appUrl().startsWith('https://'),
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
  return true;
}

export async function endSession(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

// Simple in-memory brute-force protection for the single admin login.
const failures = new Map<string, { count: number; until: number }>();

export function loginBlocked(key: string): number {
  const f = failures.get(key);
  if (!f) return 0;
  if (f.until > Date.now()) return Math.ceil((f.until - Date.now()) / 1000);
  return 0;
}

export function recordLoginFailure(key: string): void {
  const f = failures.get(key) ?? { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= 5) {
    f.until = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (f.count - 5));
  }
  failures.set(key, f);
}

export function clearLoginFailures(key: string): void {
  failures.delete(key);
}
