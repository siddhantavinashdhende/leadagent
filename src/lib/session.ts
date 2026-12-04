// Session tokens signed with HMAC-SHA256 via Web Crypto, so the proxy and the app share one implementation.

export const SESSION_COOKIE = 'la_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;

const encoder = new TextEncoder();

function secretMaterial(): string | null {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) return secret;
  const password = process.env.ADMIN_PASSWORD?.trim();
  return password ? `derived-from-password:${password}` : null;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function createSessionToken(): Promise<string | null> {
  const secret = secretMaterial();
  if (!secret) return null;
  const payload = String(Date.now() + SESSION_TTL_SECONDS * 1000);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(payload)));
  return `${payload}.${toBase64Url(sig)}`;
}

export async function verifySessionToken(token: string | undefined | null): Promise<boolean> {
  const secret = secretMaterial();
  if (!secret || !token) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !/^\d+$/.test(payload) || Number(payload) < Date.now()) return false;
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes as BufferSource, encoder.encode(payload));
}

export function authConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD?.trim());
}
