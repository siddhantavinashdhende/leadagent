import { config } from '../../env';
import type { Candidate } from '../../types';
import { hostnameOf, normalizeUrl } from '../../util';
import { isNonCompanySite } from '../domains';
import { safeFetch, throttle } from '../fetcher';

// Web search through a self-hosted SearXNG instance or a search API (Brave, Serper).

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
}

const stripTags = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

export async function webSearch(query: string, page = 1): Promise<SearchResult[]> {
  const provider = config.searchProvider();
  if (!provider) return [];
  await throttle(`search:${provider}`, provider === 'searxng' ? 2_000 : 1_200);
  if (provider === 'searxng') {
    const url = `${config.searxngUrl()}/search?format=json&pageno=${page}&q=${encodeURIComponent(query)}`;
    const res = await safeFetch(url, { headers: { accept: 'application/json' }, timeoutMs: 30_000 });
    const json = JSON.parse(res.text) as { results?: { url: string; title?: string; content?: string }[] };
    return (json.results ?? []).map((r) => ({ url: r.url, title: stripTags(r.title ?? ''), snippet: stripTags(r.content ?? '') }));
  }
  if (provider === 'brave') {
    const url = `https://api.search.brave.com/res/v1/web/search?count=20&offset=${Math.min(9, page - 1)}&q=${encodeURIComponent(query)}`;
    const res = await safeFetch(url, {
      headers: { accept: 'application/json', 'X-Subscription-Token': config.braveApiKey() },
      timeoutMs: 30_000,
    });
    const json = JSON.parse(res.text) as { web?: { results?: { url: string; title?: string; description?: string }[] } };
    return (json.web?.results ?? []).map((r) => ({ url: r.url, title: stripTags(r.title ?? ''), snippet: stripTags(r.description ?? '') }));
  }
  const res = await safeFetch('https://google.serper.dev/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-API-KEY': config.serperApiKey() },
    body: JSON.stringify({ q: query, page, num: 10 }),
    timeoutMs: 30_000,
  });
  const json = JSON.parse(res.text) as { organic?: { link: string; title?: string; snippet?: string }[] };
  return (json.organic ?? []).map((r) => ({ url: r.link, title: stripTags(r.title ?? ''), snippet: stripTags(r.snippet ?? '') }));
}

const LISTICLE = /\b(top|best)\s+\d+\b|\b\d+\s+(best|top)\b|\blist of\b|\bnear me\b|\bdirectory\b|\breviews?\b.*\bratings?\b/i;
const GENERIC_TITLE = /^(home|homepage|welcome|index|contact( us)?|about( us)?|official (web)?site|untitled|page not found|404)$/i;

/** Picks a readable company name from a page title, falling back to the domain. */
export function nameFromTitle(title: string, domain: string): string {
  const parts = title
    .split(/\s[|\-–—:·•»]\s|\s\|\s?/)
    .map((p) => p.replace(/^welcome to\s+/i, '').replace(/\s+/g, ' ').trim())
    .filter((p) => p && !GENERIC_TITLE.test(p) && p.length <= 80);
  const label = domain.split('.')[0].toLowerCase().replace(/-/g, '');
  const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best: string | null = null;
  let bestScore = 0;
  for (const p of parts) {
    const c = compact(p);
    let score = 0;
    if (c.length >= 4 && (c.includes(label) || label.includes(c))) score = 10;
    else {
      // Count words of this title segment that also appear in the domain name.
      for (const word of p.toLowerCase().split(/[^a-z0-9]+/)) if (word.length >= 3 && label.includes(word)) score += word.length >= 5 ? 2 : 1;
    }
    if (score > bestScore) {
      best = p;
      bestScore = score;
    }
  }
  if (best) return best;
  if (parts.length) return parts[0];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function isListicle(result: SearchResult): boolean {
  return LISTICLE.test(result.title);
}

/** Converts an organic web result into a company candidate (homepage + name), or null. */
export function webResultToCandidate(result: SearchResult, hint: string): Candidate | null {
  const url = normalizeUrl(result.url);
  const domain = hostnameOf(url);
  if (!url || !domain || isNonCompanySite(domain) || isListicle(result)) return null;
  const origin = new URL(url).origin + '/';
  return {
    name: nameFromTitle(result.title, domain),
    website: origin,
    source: 'web_search',
    sourceRef: domain,
    sourceUrl: url,
    searchHint: hint,
  };
}

const TITLE_WORDS = /\b(founder|co-?founder|ceo|cto|cfo|coo|cmo|owner|director|manager|head|partner|president|principal|vp|vice president|chief|lead|proprietor|chairman|md|managing|consultant|dr\.?|doctor|dentist|surgeon|architect|attorney|advocate|lawyer|engineer|specialist)\b/i;

export interface LinkedInPerson {
  kind: 'person';
  name: string;
  title: string | null;
  company: string | null;
  url: string;
}

export interface LinkedInCompany {
  kind: 'company';
  name: string;
  url: string;
}

/** Reads "Name - Title - Company | LinkedIn" style search titles. Never fetches LinkedIn itself. */
export function parseLinkedInResult(r: SearchResult): LinkedInPerson | LinkedInCompany | null {
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    return null;
  }
  if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null;
  const head = r.title.split(/\s\|\s|\s·\s/)[0].replace(/\s*LinkedIn\s*$/i, '').trim();
  const parts = head.split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
  const clean = `https://www.linkedin.com${url.pathname.replace(/\/+$/, '')}`;
  if (url.pathname.startsWith('/company/')) {
    if (!parts[0]) return null;
    return { kind: 'company', name: parts[0], url: clean };
  }
  if (!url.pathname.startsWith('/in/') || !parts[0]) return null;
  const name = parts[0].replace(/,.*$/, '').trim();
  if (name.split(/\s+/).length > 5) return null;
  let title: string | null = null;
  let company: string | null = null;
  if (parts.length >= 3) {
    title = parts[1];
    company = parts[2];
  } else if (parts.length === 2) {
    if (TITLE_WORDS.test(parts[1])) {
      const at = /^(.*?)\s+(?:at|@)\s+(.+)$/i.exec(parts[1]);
      if (at) {
        title = at[1];
        company = at[2];
      } else title = parts[1];
    } else company = parts[1];
  }
  if (!company) {
    const m = /\b(?:at|@)\s+([A-Z][\w&.,'’ -]{2,60}?)(?:[.·|,]|\s-\s|$)/.exec(r.snippet);
    if (m) company = m[1].trim();
  }
  return { kind: 'person', name, title, company, url: clean };
}

export interface XProfile {
  name: string;
  handle: string;
  url: string;
  website: string | null;
}

/** Reads "Name (@handle) / X" style search results; picks up a website from the snippet if present. */
export function parseXResult(r: SearchResult): XProfile | null {
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    return null;
  }
  if (!/(^|\.)(x|twitter)\.com$/i.test(url.hostname)) return null;
  const segs = url.pathname.split('/').filter(Boolean);
  if (segs.length !== 1 || ['search', 'home', 'explore', 'i', 'intent', 'hashtag'].includes(segs[0].toLowerCase())) return null;
  const m = /^(.*?)\s*\(@([A-Za-z0-9_]{1,15})\)/.exec(r.title);
  const name = (m?.[1] ?? r.title.split(/\s[/|]\s/)[0]).trim();
  if (!name) return null;
  const site = /\b((?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?)/i.exec(r.snippet)?.[1] ?? null;
  const website = site && !isNonCompanySite(hostnameOf(normalizeUrl(site))) ? normalizeUrl(site) : null;
  return { name, handle: segs[0], url: `https://x.com/${segs[0]}`, website };
}
