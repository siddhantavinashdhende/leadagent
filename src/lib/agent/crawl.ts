import type { CountryCode } from 'libphonenumber-js';
import { all } from '../db';
import { config } from '../env';
import { logActivity } from '../repo/activity';
import { companiesInStatus, findCompanyByDomain, mergeCompanies, updateCompany, upsertContact } from '../repo/leads';
import { getSettings } from '../repo/settings';
import type { Company, Socials } from '../types';
import { addMinutes, errorMessage, hostnameOf, jsonParse, normalizeUrl, truncate } from '../util';
import { isNonCompanySite } from './domains';
import { extractPage, rankContactLinks, type ExtractedPerson } from './extract';
import { FetchError, politeFetch } from './fetcher';
import { webSearch } from './sources/search';

// Researches each company's own website: homepage plus contact/about/team pages.

export interface SiteCrawl {
  blocked: boolean;
  pages: { url: string; title: string; text: string }[];
  emails: Map<string, string>; // email -> page where it was found
  phones: Map<string, string>;
  socials: Socials;
  people: (ExtractedPerson & { evidence: string })[];
  siteName: string | null;
  orgName: string | null;
  address: string | null;
  city: string | null;
  description: string | null;
}

const MAX_PAGES = 6;
const FALLBACK_PATHS = ['/contact', '/contact-us', '/about', '/about-us', '/team'];

/** www.example.com <-> example.com, for sites that only work on one of the two. */
function alternateHomepage(url: string): string | null {
  try {
    const u = new URL(url);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname === 'localhost') return null;
    u.hostname = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
    return u.toString();
  } catch {
    return null;
  }
}

const HOST_PROBLEM = /ENOTFOUND|EAI_AGAIN|CERT|ERR_TLS|SSL|ECONNREFUSED|ECONNRESET/i;

export async function crawlSite(homepage: string, country: CountryCode): Promise<SiteCrawl> {
  try {
    return await crawlFrom(homepage, country);
  } catch (err) {
    const alt = alternateHomepage(homepage);
    if (alt && HOST_PROBLEM.test(errorMessage(err))) return crawlFrom(alt, country);
    throw err;
  }
}

async function crawlFrom(homepage: string, country: CountryCode): Promise<SiteCrawl> {
  const result: SiteCrawl = {
    blocked: false,
    pages: [],
    emails: new Map(),
    phones: new Map(),
    socials: {},
    people: [],
    siteName: null,
    orgName: null,
    address: null,
    city: null,
    description: null,
  };
  const visited = new Set<string>();

  const visit = async (url: string): Promise<ReturnType<typeof extractPage> | null> => {
    const key = url.replace(/\/+$/, '');
    if (visited.has(key)) return null;
    visited.add(key);
    let res;
    try {
      res = await politeFetch(url, { timeoutMs: 15_000, maxBytes: 2_500_000 });
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) return null;
      if (result.pages.length === 0) throw err; // homepage failure is fatal for this crawl
      return null;
    }
    if (!res) {
      if (result.pages.length === 0) result.blocked = true;
      return null;
    }
    if (!/html|xml/i.test(res.contentType) && res.contentType) return null;
    const page = extractPage(res.text, res.url, country);
    result.pages.push({ url: res.url, title: page.title, text: page.text });
    for (const e of page.emails) if (!result.emails.has(e)) result.emails.set(e, res.url);
    for (const p of page.phones) if (!result.phones.has(p)) result.phones.set(p, res.url);
    for (const [k, v] of Object.entries(page.socials) as [keyof Socials, string][]) if (!result.socials[k]) result.socials[k] = v;
    for (const person of page.people) result.people.push({ ...person, evidence: res.url });
    result.siteName ??= page.siteName || null;
    result.orgName ??= page.org.name ?? null;
    result.address ??= page.org.address ?? null;
    result.city ??= page.org.city ?? null;
    result.description ??= page.description || null;
    return page;
  };

  const home = await visit(homepage);
  if (!home) return result;
  const base = new URL(home.url);
  const queue = rankContactLinks(home.links, home.url, MAX_PAGES - 1);
  if (queue.length < 2) {
    for (const p of FALLBACK_PATHS) {
      const u = new URL(p, base).toString();
      if (!queue.includes(u)) queue.push(u);
    }
  }
  for (const url of queue) {
    if (result.pages.length >= MAX_PAGES) break;
    const page = await visit(url);
    // A contact page often links to a separate team page and vice versa.
    if (page && result.pages.length < MAX_PAGES) {
      for (const extra of rankContactLinks(page.links, home.url, 2)) if (!queue.includes(extra)) queue.push(extra);
    }
  }
  return result;
}

function pageTextFor(crawl: SiteCrawl): string {
  const budget = 18_000;
  const out: string[] = [];
  let used = 0;
  for (const p of crawl.pages) {
    const chunk = `### ${p.title || 'Page'} (${p.url})\n${truncate(p.text, 6_000)}`;
    if (used + chunk.length > budget) {
      out.push(truncate(chunk, Math.max(0, budget - used)));
      break;
    }
    out.push(chunk);
    used += chunk.length;
  }
  return out.join('\n\n');
}

function looksLikeDomainName(name: string, domain: string | null): boolean {
  if (!domain) return false;
  const label = domain.split('.')[0];
  return name.toLowerCase().replace(/[^a-z0-9]/g, '') === label.replace(/[^a-z0-9]/g, '');
}

/** Folds website-less records with the same name (e.g. from LinkedIn results) into this company. */
function mergeNamedStubs(companyId: number, name: string): void {
  const stubs = all<{ id: number }>(
    "SELECT id FROM companies WHERE id != ? AND lower(name) = lower(?) AND website IS NULL AND status IN ('resolve', 'ready')",
    companyId,
    name,
  );
  for (const stub of stubs) mergeCompanies(companyId, stub.id);
}

async function crawlCompany(company: Company, country: CountryCode): Promise<void> {
  if (!company.website) {
    updateCompany(company.id, { status: 'ready' });
    return;
  }
  try {
    const crawl = await crawlSite(company.website, country);
    if (crawl.blocked) {
      updateCompany(company.id, { status: 'ready', error: 'Website disallows crawling (robots.txt)', crawled_at: new Date().toISOString() });
      logActivity('crawl', `${company.name}: robots.txt disallows crawling; using listing data only.`);
      return;
    }
    const socials = { ...jsonParse<Socials>(company.socials, {}), ...crawl.socials };
    // Keep the address that actually worked (e.g. without "www." or after a redirect on the same domain).
    const workedAt = crawl.pages[0] ? new URL(crawl.pages[0].url).origin + '/' : null;
    const website = workedAt && hostnameOf(workedAt) === company.domain ? workedAt : company.website;
    const declared = (crawl.orgName || crawl.siteName || '').replace(/\s+/g, ' ').trim();
    // Names from web search titles are guesses; a name the site declares about itself is better.
    const betterName =
      declared && declared.length >= 2 && declared.length <= 100 && (company.source === 'web_search' || looksLikeDomainName(company.name, company.domain))
        ? declared
        : null;
    const firstPhone = [...crawl.phones.keys()][0] ?? null;
    updateCompany(company.id, {
      status: 'ready',
      website,
      page_text: pageTextFor(crawl),
      crawled_at: new Date().toISOString(),
      error: null,
      socials: JSON.stringify(socials),
      phone: company.phone ?? firstPhone,
      address: company.address ?? crawl.address,
      city: company.city ?? crawl.city,
      summary: company.summary ?? (crawl.description ? truncate(crawl.description, 400) : null),
      ...(betterName ? { name: truncate(betterName, 120) } : {}),
    });
    if (betterName) mergeNamedStubs(company.id, betterName);
    for (const [email, url] of crawl.emails) {
      upsertContact({ company_id: company.id, email, email_source: 'published', email_evidence: url, source: 'website', confidence: 1 });
    }
    for (const person of crawl.people) {
      const email = person.email?.toLowerCase();
      const published = email && crawl.emails.has(email);
      upsertContact({
        company_id: company.id,
        name: person.name,
        title: person.title ?? null,
        email: published ? email : undefined,
        email_source: published ? 'published' : undefined,
        email_evidence: published ? crawl.emails.get(email!) : undefined,
        phone: person.phone ?? null,
        phone_evidence: person.phone ? person.evidence : null,
        linkedin_url: person.linkedin ?? null,
        x_url: person.x ?? null,
        socials: person.socials ? JSON.stringify(person.socials) : undefined,
        profile_evidence: person.evidence,
        source: 'website',
      });
    }
    const named = new Set(crawl.people.map((p) => p.name.toLowerCase())).size;
    logActivity(
      'crawl',
      `${company.name}: read ${crawl.pages.length} page(s), found ${crawl.emails.size} email(s), ${crawl.phones.size} phone number(s)` +
        (named ? ` and ${named} named ${named === 1 ? 'person' : 'people'}.` : '.'),
    );
  } catch (err) {
    const attempts = company.attempts + 1;
    // A domain that does not resolve or has a broken certificate will not fix itself within the hour.
    const permanent = /ENOTFOUND|CERT|ERR_TLS|HTTP 4\d\d/i.test(errorMessage(err));
    const giveUp = permanent || attempts >= 3;
    updateCompany(company.id, {
      attempts,
      error: truncate(errorMessage(err), 300),
      status: giveUp ? 'ready' : 'crawl',
      next_attempt_at: giveUp ? null : addMinutes(new Date(), 30 * attempts).toISOString(),
    });
    logActivity('crawl', `${company.name}: website fetch failed (${truncate(errorMessage(err), 160)})${giveUp ? '; continuing with listing data' : '; will retry'}.`, {
      level: 'warn',
    });
  }
}

export async function processCrawlQueue(limit: number): Promise<number> {
  const companies = companiesInStatus('crawl', limit);
  if (!companies.length) return 0;
  const country = (getSettings().default_country || 'US') as CountryCode;
  // Different companies are different hosts, so they can be crawled in parallel.
  await Promise.all(companies.map((c) => crawlCompany(c, country)));
  return companies.length;
}

const STOP = new Set(['the', 'and', 'of', 'pvt', 'ltd', 'llc', 'inc', 'co', 'company', 'private', 'limited', 'group', 'services', 'solutions', 'india', 'global']);

function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

/** Finds the official website for companies discovered without one (e.g. from LinkedIn results). */
export async function processResolveQueue(limit: number): Promise<number> {
  const companies = companiesInStatus('resolve', limit);
  if (!companies.length) return 0;
  if (!config.searchProvider()) {
    for (const c of companies) updateCompany(c.id, { status: 'ready' });
    return companies.length;
  }
  for (const company of companies) {
    try {
      const query = `"${company.name}" ${company.city ?? company.search_hint ?? ''}`.trim();
      const results = await webSearch(query, 1);
      const tokens = nameTokens(company.name);
      const compactName = tokens.join('');
      let website: string | null = null;
      for (const r of results.slice(0, 8)) {
        const url = normalizeUrl(r.url);
        const domain = hostnameOf(url);
        if (!url || !domain || isNonCompanySite(domain)) continue;
        const label = domain.split('.')[0].replace(/-/g, '');
        const titleLower = r.title.toLowerCase();
        const domainHit = (compactName.length >= 4 && label.includes(compactName.slice(0, 8))) || tokens.some((t) => t.length >= 4 && label.includes(t));
        const titleHit = tokens.length > 0 && tokens.filter((t) => titleLower.includes(t)).length >= Math.min(2, tokens.length);
        if (domainHit && titleHit) {
          website = new URL(url).origin + '/';
          break;
        }
      }
      if (website) {
        const domain = hostnameOf(website)!;
        const owner = findCompanyByDomain(domain);
        if (owner && owner.id !== company.id) {
          // Same business found twice (e.g. LinkedIn and web search): keep the researched record.
          mergeCompanies(owner.id, company.id);
          continue;
        }
        updateCompany(company.id, { website, domain, status: 'crawl' });
      } else {
        updateCompany(company.id, { status: 'ready', error: 'Official website not found' });
      }
    } catch (err) {
      const attempts = company.attempts + 1;
      updateCompany(company.id, {
        attempts,
        error: truncate(errorMessage(err), 300),
        status: attempts >= 3 ? 'ready' : 'resolve',
        next_attempt_at: addMinutes(new Date(), 20 * attempts).toISOString(),
      });
    }
  }
  return companies.length;
}
