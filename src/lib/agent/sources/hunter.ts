import { config } from '../../env';
import { logActivity } from '../../repo/activity';
import { getState, setState } from '../../repo/settings';
import type { EmailStatus } from '../../types';
import { FetchError, safeFetch, throttle } from '../fetcher';

// Optional Hunter.io connector: named people with positions, emails, phones and social
// profiles for a company domain. Credits are capped per day (HUNTER_DAILY_LIMIT).

export interface HunterPerson {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  linkedin: string | null;
  x: string | null;
  phone: string | null;
  confidence: number;
  verification: string | null;
  sourceUrl: string | null;
}

export interface HunterDomainResult {
  organization: string | null;
  pattern: string | null;
  acceptAll: boolean;
  people: HunterPerson[];
}

let pausedUntil = 0;
const today = () => new Date().toISOString().slice(0, 10);

function creditsUsed(): number {
  const u = getState<{ day: string; used: number }>('hunter_usage', { day: today(), used: 0 });
  return u.day === today() ? u.used : 0;
}

export function hunterAvailable(): boolean {
  return Boolean(config.hunterApiKey()) && Date.now() >= pausedUntil && creditsUsed() < config.hunterDailyLimit();
}

function linkedinUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return s.replace(/\/+$/, '');
  return `https://www.linkedin.com/in/${s.replace(/^\/?(in\/)?/, '').replace(/\/+$/, '')}`;
}

function xUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  if (/^https?:\/\//i.test(s)) return s.replace(/twitter\.com/i, 'x.com').replace(/\/+$/, '');
  return `https://x.com/${s.replace(/^@/, '')}`;
}

async function call(path: string, params: Record<string, string>): Promise<{ data?: Record<string, unknown> } | 'claimed' | null> {
  if (!hunterAvailable()) return null;
  await throttle('hunter', 300);
  setState('hunter_usage', { day: today(), used: creditsUsed() + 1 });
  try {
    const res = await safeFetch(`${config.hunterApiUrl()}/${path}?${new URLSearchParams(params)}`, {
      headers: { accept: 'application/json', 'X-API-KEY': config.hunterApiKey() },
      timeoutMs: 30_000,
    });
    return JSON.parse(res.text);
  } catch (err) {
    if (err instanceof FetchError && err.status === 451) return 'claimed'; // the person asked Hunter to remove their data
    if (err instanceof FetchError && (err.status === 401 || err.status === 403)) {
      pausedUntil = Date.now() + 6 * 3600_000;
      logActivity('system', 'Hunter.io rejected the API key (HUNTER_API_KEY). Paused for 6 hours.', { level: 'error' });
    } else if (err instanceof FetchError && err.status === 429) {
      pausedUntil = Date.now() + 6 * 3600_000;
      logActivity('system', 'Hunter.io usage limit reached. Paused for 6 hours.', { level: 'warn' });
    } else {
      logActivity('system', `Hunter.io request failed: ${(err as Error).message}`, { level: 'warn' });
    }
    return null;
  }
}

function person(raw: Record<string, unknown>, emailKey: 'value' | 'email'): HunterPerson {
  const sources = Array.isArray(raw.sources) ? (raw.sources as { uri?: string }[]) : [];
  const verification = (raw.verification as { status?: string } | undefined)?.status ?? null;
  return {
    email: typeof raw[emailKey] === 'string' ? (raw[emailKey] as string).toLowerCase() : null,
    firstName: (raw.first_name as string) || null,
    lastName: (raw.last_name as string) || null,
    position: (raw.position as string) || null,
    linkedin: linkedinUrl(raw.linkedin ?? raw.linkedin_url),
    x: xUrl(raw.twitter),
    phone: (raw.phone_number as string) || null,
    confidence: Number(raw.confidence ?? raw.score ?? 0) || 0,
    verification,
    sourceUrl: sources.find((s) => s.uri)?.uri ?? null,
  };
}

export async function hunterDomainSearch(domain: string): Promise<HunterDomainResult | null> {
  const json = await call('domain-search', { domain, type: 'personal', limit: '10' });
  if (!json || json === 'claimed' || !json.data) return null;
  const d = json.data;
  const emails = Array.isArray(d.emails) ? (d.emails as Record<string, unknown>[]) : [];
  return {
    organization: (d.organization as string) || null,
    pattern: typeof d.pattern === 'string' && d.pattern ? d.pattern : null,
    acceptAll: d.accept_all === true,
    people: emails.map((e) => person(e, 'value')).filter((p) => p.email || p.firstName),
  };
}

export async function hunterEmailFinder(domain: string, fullName: string): Promise<HunterPerson | null> {
  const json = await call('email-finder', { domain, full_name: fullName });
  if (!json || json === 'claimed' || !json.data) return null;
  return person(json.data, 'email');
}

/** Maps Hunter's verification result onto this app's email labels. */
export function hunterEmailStatus(p: Pick<HunterPerson, 'verification' | 'sourceUrl'>): EmailStatus {
  if (p.verification === 'valid') return 'verified';
  if (p.verification === 'invalid') return 'invalid';
  if (p.verification === 'accept_all') return 'valid';
  return p.sourceUrl ? 'valid' : 'guessed';
}
