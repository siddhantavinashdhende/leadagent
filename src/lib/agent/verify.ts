import dns from 'node:dns/promises';
import { config } from '../env';
import type { EmailSource, EmailStatus } from '../types';
import { FREEMAIL_DOMAINS, isDisposableDomain, isJunkEmail, isRoleAddress, sameOrganizationDomain } from './domains';

// Email checks that need no paid service: syntax, junk patterns, disposable
// domains, DNS mail routing (MX), and whether the address belongs to the company.

type DomainMail = 'mx' | 'a-only' | 'null-mx' | 'nxdomain' | 'unknown';

const cache = new Map<string, { result: DomainMail; at: number }>();
const TTL = 12 * 3600_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), ms))]);
}

export async function domainMailStatus(domain: string): Promise<DomainMail> {
  if (!config.emailMxCheck()) return 'mx';
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < TTL) return hit.result;
  let result: DomainMail;
  try {
    const mx = await withTimeout(dns.resolveMx(domain), 8_000);
    if (mx.length === 1 && (mx[0].exchange === '' || mx[0].exchange === '.')) result = 'null-mx';
    else result = mx.length ? 'mx' : 'a-only';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      try {
        const a = await withTimeout(dns.resolve4(domain), 8_000);
        result = a.length ? 'a-only' : 'nxdomain';
      } catch {
        result = 'nxdomain';
      }
    } else {
      result = 'unknown';
    }
  }
  cache.set(domain, { result, at: Date.now() });
  return result;
}

export interface EmailCheck {
  email: string;
  status: EmailStatus;
  type: 'personal' | 'role';
  freemail: boolean;
  domainMatch: boolean;
  confidence: number;
  reason: string;
}

const SYNTAX = /^[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export async function checkEmail(
  rawEmail: string,
  opts: { companyDomain?: string | null; source: EmailSource | null },
): Promise<EmailCheck> {
  const email = rawEmail.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const type = isRoleAddress(local) ? 'role' : 'personal';
  const freemail = FREEMAIL_DOMAINS.has(domain);
  const domainMatch = sameOrganizationDomain(domain, opts.companyDomain ?? null);
  const base = { email, type, freemail, domainMatch } as const;

  if (!SYNTAX.test(email) || isJunkEmail(email)) return { ...base, status: 'invalid', confidence: 0, reason: 'Not a usable address' };
  if (isDisposableDomain(domain)) return { ...base, status: 'invalid', confidence: 0, reason: 'Disposable email domain' };

  const mail = await domainMailStatus(domain);
  if (mail === 'nxdomain') return { ...base, status: 'invalid', confidence: 0, reason: 'Domain does not exist' };
  if (mail === 'null-mx') return { ...base, status: 'invalid', confidence: 0, reason: 'Domain does not accept email' };
  if (mail === 'a-only') return { ...base, status: 'risky', confidence: 30, reason: 'Domain has no MX record' };
  if (mail === 'unknown') return { ...base, status: 'risky', confidence: 35, reason: 'DNS lookup failed; retry later' };

  if (opts.source === 'inferred') {
    return { ...base, status: 'guessed', confidence: 50, reason: 'Built from the company email pattern; not published' };
  }
  if (domainMatch) {
    const confidence = opts.source === 'published' ? 95 : 90;
    return { ...base, status: 'verified', confidence, reason: 'Published by the business on its own domain; domain accepts mail' };
  }
  return {
    ...base,
    status: 'valid',
    confidence: freemail ? 80 : 70,
    reason: freemail ? 'Published free-mail address; domain accepts mail' : 'Published address on another domain; domain accepts mail',
  };
}
