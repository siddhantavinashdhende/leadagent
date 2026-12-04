import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { findPhoneNumbersInText, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import type { Socials } from '../types';
import { isJunkEmail, sameOrganizationDomain } from './domains';

// Pulls contact signals out of a single HTML page.

export interface JsonLdOrg {
  name?: string;
  telephones: string[];
  emails: string[];
  address?: string;
  city?: string;
  country?: string;
  sameAs: string[];
}

/** A person named on a page, with whatever contact details sit next to their name. */
export interface ExtractedPerson {
  name: string;
  title?: string;
  email?: string;
  phone?: string;
  linkedin?: string;
  x?: string;
  socials?: Record<string, string>;
  source: 'jsonld' | 'card';
}

/** @deprecated kept for older imports */
export type JsonLdPerson = ExtractedPerson;

export interface PageExtract {
  url: string;
  title: string;
  description: string;
  siteName: string;
  text: string;
  emails: string[];
  phones: string[];
  socials: Socials;
  links: { url: string; text: string }[];
  org: JsonLdOrg;
  people: ExtractedPerson[];
}

const EMAIL_RE = /[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}/gi;
const EMAIL_EXACT = /^[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const OBFUSCATED_RE =
  /([a-z0-9][a-z0-9._%+-]{0,63})\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\})\s*([a-z0-9-]+(?:\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\}|\.)\s*[a-z0-9-]+)+)/gi;

export function normalizeEmail(raw: string): string | null {
  let e = raw.trim().toLowerCase();
  try {
    e = decodeURIComponent(e);
  } catch {
    /* keep as-is */
  }
  e = e.replace(/^mailto:/, '').split('?')[0].trim();
  e = e.replace(/^[<("'\s]+|[>)"'.,;:\s]+$/g, '');
  if (!EMAIL_EXACT.test(e)) return null;
  if (e.includes('..')) return null;
  if (isJunkEmail(e)) return null;
  return e;
}

/** Decodes Cloudflare's email obfuscation ("data-cfemail" hex string). */
export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2 !== 0) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  return out;
}

export function extractEmailsFromText(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(EMAIL_RE)) {
    const e = normalizeEmail(m[0]);
    if (e) found.add(e);
  }
  for (const m of text.matchAll(OBFUSCATED_RE)) {
    const domain = m[2].replace(/\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\)|\{\s*dot\s*\})\s*/gi, '.').replace(/\s+/g, '');
    const e = normalizeEmail(`${m[1]}@${domain}`);
    if (e) found.add(e);
  }
  return [...found];
}

export function formatPhone(raw: string, country: CountryCode): string | null {
  const parsed = parsePhoneNumberFromString(raw, country);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.formatInternational();
}

export function extractPhonesFromText(text: string, country: CountryCode, max = 5): string[] {
  const out = new Set<string>();
  for (const found of findPhoneNumbersInText(text, { defaultCountry: country })) {
    if (!found.number.isValid()) continue;
    if (found.number.nationalNumber.length < 7) continue;
    out.add(found.number.formatInternational());
    if (out.size >= max) break;
  }
  return [...out];
}

function visibleText($: CheerioAPI): string {
  $('script, style, noscript, svg, iframe, template, canvas, head').remove();
  $('br, p, div, li, tr, td, th, h1, h2, h3, h4, h5, h6, section, article, header, footer, address, dd, dt, span.name, figcaption').each(
    (_, el) => {
      $(el).append('\n');
    },
  );
  return $('body')
    .text()
    .replace(/[ \t ​]+/g, ' ')
    .replace(/ *\n[\s\n]*/g, '\n')
    .trim();
}

const SOCIAL_RULES: { key: keyof Socials; host: RegExp; reject: RegExp }[] = [
  { key: 'linkedin', host: /(^|\.)linkedin\.com$/, reject: /\/(share|sharing|shareArticle|feed|posts|pulse|jobs)\b/i },
  { key: 'x', host: /(^|\.)(twitter|x)\.com$/, reject: /\/(intent|share|home|search|hashtag|i|status)\b/i },
  { key: 'facebook', host: /(^|\.)facebook\.com$/, reject: /(sharer|\/dialog\/|\/plugins\/|\/share\b|\/tr\b)/i },
  { key: 'instagram', host: /(^|\.)instagram\.com$/, reject: /\/(p|reel|explore|stories)\//i },
  { key: 'youtube', host: /(^|\.)youtube\.com$/, reject: /\/(watch|embed|results|shorts)\b/i },
];

function socialFor(url: URL): { key: keyof Socials; url: string } | null {
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  for (const rule of SOCIAL_RULES) {
    if (!rule.host.test(host)) continue;
    if (rule.reject.test(url.pathname)) return null;
    if (url.pathname === '/' || url.pathname === '') return null;
    return { key: rule.key, url: `https://${host}${url.pathname.replace(/\/+$/, '')}` };
  }
  return null;
}

function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function str(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number') return String(v);
  return undefined;
}

const NON_ORG_TYPES = new Set(['WebSite', 'WebPage', 'BreadcrumbList', 'ImageObject', 'SiteNavigationElement', 'SearchAction', 'ListItem', 'Article', 'BlogPosting', 'FAQPage', 'Question', 'Answer', 'Product', 'Offer', 'Review', 'AggregateRating', 'VideoObject', 'ItemList', 'ReadAction', 'EntryPoint']);

function walkJsonLd(node: unknown, org: JsonLdOrg, people: ExtractedPerson[], depth = 0) {
  if (depth > 8 || node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node) walkJsonLd(n, org, people, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  const types = asArray(obj['@type'] as string | string[]).map(String);
  if (types.includes('Person')) {
    const name = str(obj.name);
    if (name) {
      const person: ExtractedPerson = { name, title: str(obj.jobTitle), email: str(obj.email)?.replace(/^mailto:/i, ''), source: 'jsonld' };
      const tel = str(obj.telephone);
      if (tel) person.phone = tel;
      for (const link of asArray(obj.sameAs as string | string[])) {
        try {
          const prof = personalProfile(new URL(String(link)));
          if (prof) assignProfile(person, prof.key, prof.url);
        } catch {
          /* ignore */
        }
      }
      people.push(person);
    }
  } else if (types.length && !types.some((t) => NON_ORG_TYPES.has(t))) {
    if (!org.name) org.name = str(obj.name);
    for (const t of asArray(obj.telephone as string | string[])) if (str(t)) org.telephones.push(str(t)!);
    for (const e of asArray(obj.email as string | string[])) if (str(e)) org.emails.push(str(e)!.replace(/^mailto:/i, ''));
    for (const s of asArray(obj.sameAs as string | string[])) if (str(s)) org.sameAs.push(str(s)!);
    const addr = obj.address as Record<string, unknown> | string | undefined;
    if (addr && !org.address) {
      if (typeof addr === 'string') org.address = addr;
      else if (typeof addr === 'object') {
        org.address = [str(addr.streetAddress), str(addr.addressLocality), str(addr.addressRegion), str(addr.postalCode)]
          .filter(Boolean)
          .join(', ');
        org.city = str(addr.addressLocality);
        const country = addr.addressCountry;
        org.country = typeof country === 'object' && country ? str((country as Record<string, unknown>).name) : str(country);
      }
    }
  }
  for (const [key, value] of Object.entries(obj)) {
    if (key === '@context') continue;
    if (value && typeof value === 'object') walkJsonLd(value, org, people, depth + 1);
  }
}

export function extractPage(html: string, pageUrl: string, country: CountryCode): PageExtract {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  const description = ($('meta[name="description"]').attr('content') ?? '').trim();
  const siteName = ($('meta[property="og:site_name"]').attr('content') ?? '').trim();

  const emails = new Set<string>();
  const phones = new Set<string>();
  const socials: Socials = {};
  const links: { url: string; text: string }[] = [];
  const seenLinks = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const lower = href.toLowerCase();
    if (lower.startsWith('mailto:')) {
      for (const part of href.slice(7).split('?')[0].split(/[,;]/)) {
        const e = normalizeEmail(part);
        if (e) emails.add(e);
      }
      return;
    }
    if (lower.startsWith('tel:')) {
      const p = formatPhone(decodeURIComponent(href.slice(4)), country);
      if (p) phones.add(p);
      return;
    }
    if (lower.includes('/cdn-cgi/l/email-protection#')) {
      const decoded = decodeCfEmail(href.split('#')[1] ?? '');
      const e = decoded ? normalizeEmail(decoded) : null;
      if (e) emails.add(e);
      return;
    }
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    const social = socialFor(url);
    if (social) {
      if (!socials[social.key]) socials[social.key] = social.url;
      return;
    }
    if (sameOrganizationDomain(url.hostname, base.hostname)) {
      url.hash = '';
      const key = url.toString();
      if (!seenLinks.has(key)) {
        seenLinks.add(key);
        links.push({ url: key, text: $(el).text().replace(/\s+/g, ' ').trim().slice(0, 80) });
      }
    }
  });

  $('[data-cfemail]').each((_, el) => {
    const decoded = decodeCfEmail($(el).attr('data-cfemail') ?? '');
    const e = decoded ? normalizeEmail(decoded) : null;
    if (e) emails.add(e);
  });
  $('[itemprop="email"]').each((_, el) => {
    const e = normalizeEmail($(el).attr('content') ?? $(el).text());
    if (e) emails.add(e);
  });
  $('[itemprop="telephone"]').each((_, el) => {
    const p = formatPhone($(el).attr('content') ?? $(el).text(), country);
    if (p) phones.add(p);
  });

  const org: JsonLdOrg = { telephones: [], emails: [], sameAs: [] };
  const people: ExtractedPerson[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walkJsonLd(JSON.parse($(el).text()), org, people);
    } catch {
      /* invalid JSON-LD is common; ignore */
    }
  });
  for (const e of [...org.emails, ...people.map((p) => p.email ?? '')]) {
    const n = e ? normalizeEmail(e) : null;
    if (n) emails.add(n);
  }
  for (const t of org.telephones) {
    const p = formatPhone(t, country);
    if (p) phones.add(p);
  }
  for (const s of org.sameAs) {
    try {
      const social = socialFor(new URL(s));
      if (social && !socials[social.key]) socials[social.key] = social.url;
    } catch {
      /* ignore */
    }
  }

  const cards = extractPeopleCards($, base, country);
  for (const p of people) if (p.phone) p.phone = formatPhone(p.phone, country) ?? undefined;

  // Attributes and inline scripts sometimes carry addresses that are not in visible text.
  for (const e of extractEmailsFromText(html.replace(/<script[\s\S]*?<\/script>/gi, ' '))) emails.add(e);
  const text = visibleText($);
  for (const e of extractEmailsFromText(text)) emails.add(e);
  if (phones.size < 3) for (const p of extractPhonesFromText(text, country, 3)) phones.add(p);

  return {
    url: pageUrl,
    title,
    description,
    siteName,
    text,
    emails: [...emails],
    phones: [...phones].slice(0, 8),
    socials,
    links,
    org,
    people: mergePeople([...people, ...cards]).filter((p) => p.name.length <= 80),
  };
}

const PAGE_HINTS: { re: RegExp; score: number }[] = [
  { re: /contact|kontakt|contacto|contato|reach-?us|get-?in-?touch|enquir|inquir|write-?to-?us/i, score: 10 },
  { re: /team|people|leadership|management|staff|founder|directors|our-?doctors|doctors|experts|attorneys|lawyers|partners|faculty|board/i, score: 8 },
  { re: /impressum|imprint|legal-?notice|mentions-?legales/i, score: 7 },
  { re: /about|who-?we-?are|our-?story|company|profile|overview/i, score: 6 },
  { re: /locations?|branches|offices|clinics|stores/i, score: 3 },
];
const PAGE_REJECT = /\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|pptx?|mp4|mp3)$|\/(wp-admin|wp-login|login|signin|sign-in|register|cart|checkout|account|search|tag|category|feed|privacy|terms|cookie|careers|jobs)\b/i;

/** Ranks same-site links that are likely to contain contact or team details. */
export function rankContactLinks(links: { url: string; text: string }[], homepage: string, max = 5): string[] {
  const scored: { url: string; score: number }[] = [];
  const home = new URL(homepage);
  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link.url);
    } catch {
      continue;
    }
    if (url.pathname === home.pathname || url.pathname === '/' || PAGE_REJECT.test(url.pathname)) continue;
    const haystack = `${url.pathname} ${link.text}`;
    let score = 0;
    for (const hint of PAGE_HINTS) if (hint.re.test(haystack)) score = Math.max(score, hint.score);
    if (!score) continue;
    score -= Math.min(4, url.pathname.split('/').filter(Boolean).length - 1); // prefer shallow pages
    if (url.search) score -= 2;
    scored.push({ url: url.toString(), score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out: string[] = [];
  for (const s of scored) {
    if (!out.includes(s.url)) out.push(s.url);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------- people on team pages

const PERSON_PROFILES: { key: string; host: RegExp; path: RegExp }[] = [
  { key: 'linkedin', host: /(^|\.)linkedin\.com$/, path: /^\/(in|pub)\/[^/]+/i },
  { key: 'x', host: /(^|\.)(twitter|x)\.com$/, path: /^\/[A-Za-z0-9_]{1,15}\/?$/ },
  { key: 'instagram', host: /(^|\.)instagram\.com$/, path: /^\/[A-Za-z0-9_.]{1,30}\/?$/ },
  { key: 'facebook', host: /(^|\.)facebook\.com$/, path: /^\/(?!sharer|dialog|plugins|share|tr\b|pages\b)[A-Za-z0-9.]{3,}\/?$/ },
  { key: 'github', host: /(^|\.)github\.com$/, path: /^\/[A-Za-z0-9-]{1,39}\/?$/ },
];

const RESERVED_HANDLES = /^\/(home|share|intent|search|explore|hashtag|i|login|signup|about|help|privacy|tos|settings)\/?$/i;

/** A link to an individual's public profile (not a share button or company page). */
export function personalProfile(url: URL): { key: string; url: string } | null {
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^[a-z]{2}\./, '');
  for (const p of PERSON_PROFILES) {
    if (!p.host.test(host) && !p.host.test(url.hostname.toLowerCase())) continue;
    if (!p.path.test(url.pathname) || RESERVED_HANDLES.test(url.pathname)) return null;
    const path = url.pathname.replace(/\/+$/, '');
    const canonicalHost = p.key === 'x' ? 'x.com' : p.key === 'linkedin' ? 'www.linkedin.com' : host;
    return { key: p.key, url: `https://${canonicalHost}${path}` };
  }
  return null;
}

function assignProfile(person: ExtractedPerson, key: string, url: string) {
  if (key === 'linkedin') person.linkedin ??= url;
  else if (key === 'x') person.x ??= url;
  else {
    person.socials ??= {};
    person.socials[key] ??= url;
  }
}

const HONORIFIC_WORD = /^(dr|mr|mrs|ms|miss|prof|er|adv|ca|cs|sir|shri|smt)\.?$/i;
const NAME_STOP =
  /\b(our|team|contact|about|read|more|learn|book|appointment|services?|clinic|hospital|company|pvt|ltd|llp|inc|call|email|follow|view|profile|meet|welcome|home|menu|login|search|privacy|terms|policy|testimonials?|reviews?|blog|news|careers?|copyright|rights|reserved|address|phone|open|hours|monday|sunday|india|street|road|floor)\b/i;

/** Words that make a line a job title or a heading rather than someone's name. */
const NOT_A_NAME =
  /\b(founder|co-?founder|owner|proprietor|ceo|cfo|cto|coo|cmo|cio|chief|president|chair\w*|director|head|manager|partner|principal|officer|executive|vp|dentist|doctor|surgeon|physician|consultant|specialist|engineer|developer|designer|architect|advocate|attorney|lawyer|solicitor|accountant|analyst|associate|assistant|coordinator|administrator|supervisor|advis[eo]r|counsel|secretary|treasurer|trainer|teacher|professor|therapist|nurse|pharmacist|orthodontist|technician|agent|broker|realtor|editor|producer|strategist|recruiter|staff|department|leadership|management)\b/i;

export function isPersonName(raw: string): boolean {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (t.length < 4 || t.length > 50 || /[\d@|:;!?/\\<>{}[\]()"“”]/.test(t)) return false;
  if (NAME_STOP.test(t) || NOT_A_NAME.test(t)) return false;
  const words = t.split(' ').filter((w) => !HONORIFIC_WORD.test(w));
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^[A-Z][a-zA-Z'’.-]*$/.test(w) && !/^[A-Z]{3,}$/.test(w));
}

const JOB_WORDS =
  /\b(founder|co-?founder|owner|proprietor|ceo|cfo|cto|coo|cmo|cio|chief|president|chair\w*|director|head|manager|partner|principal|lead|officer|executive|vp|dentist|doctor|surgeon|physician|consultant|specialist|engineer|developer|designer|architect|advocate|attorney|lawyer|solicitor|accountant|analyst|associate|assistant|coordinator|administrator|supervisor|advis[eo]r|counsel|secretary|treasurer|trainer|teacher|professor|therapist|nurse|pharmacist|orthodontist|periodontist|endodontist|hygienist|technician|agent|broker|realtor|editor|producer|strategist|recruiter|mds|bds|mbbs|ms|md|ca|cpa)\b/i;

const NOT_STAFF = /testimonial|review|quote|client|customer|feedback|blog|post|comment|author|news|press|event|partner-logo|logo/i;
const CARD_HINT = /team|member|staff|person|people|profile|doctor|founder|leader|management|director|bio|faculty|expert|consultant|speaker|employee|crew|board|card/i;
const SKIP_TAGS = new Set(['body', 'html', 'main', 'header', 'footer', 'nav', 'form', 'ul', 'ol', 'table', 'tbody']);
const LINE_BREAK_TAGS = new Set(['br', 'p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'dt', 'dd', 'figcaption', 'small', 'em']);

type El = Parameters<CheerioAPI>[0];

function linesOf($: CheerioAPI, el: El): string[] {
  const clone = $(el).clone();
  clone.find('script, style, noscript, svg, button, img').remove();
  clone.find('*').each((_, node) => {
    const tag = (node as { tagName?: string }).tagName?.toLowerCase() ?? '';
    const cls = $(node).attr('class') ?? '';
    if (tag === 'br') $(node).replaceWith('\n');
    else if (LINE_BREAK_TAGS.has(tag) || /name|title|role|designation|position|job/i.test(cls)) {
      $(node).prepend('\n');
      $(node).append('\n');
    }
  });
  return clone
    .text()
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function cleanName(line: string): string {
  // "Dr. Priya Kulkarni, MDS" -> "Dr. Priya Kulkarni"
  return line.split(/\s*[,–—|]\s*|\s+-\s+/)[0].trim();
}

function parseCard($: CheerioAPI, el: El, base: URL, country: CountryCode): ExtractedPerson | null {
  const lines = linesOf($, el).filter((l) => l.length <= 140);
  const nameIdx = lines.findIndex((l) => isPersonName(cleanName(l)));
  if (nameIdx < 0) return null;
  const name = cleanName(lines[nameIdx]);
  const person: ExtractedPerson = { name, source: 'card' };

  // Title: the job-like line next to the name (often right after it, sometimes before).
  const near = [lines[nameIdx].slice(cleanName(lines[nameIdx]).length).replace(/^[\s,–—|-]+/, ''), lines[nameIdx + 1], lines[nameIdx + 2], lines[nameIdx - 1]];
  const title = near.find((l) => l && l.length <= 90 && JOB_WORDS.test(l) && !l.includes('@') && !isPersonName(l) && !/^(read|view|book|call|email)\b/i.test(l));
  if (title) person.title = title.replace(/\s+/g, ' ').trim();

  const $el = $(el);
  const nameTokens = name.toLowerCase().split(/\s+/).filter((w) => w.length >= 3 && !HONORIFIC_WORD.test(w));
  const ownsEmail = (e: string) => {
    const local = e.split('@')[0];
    return nameTokens.some((t) => local.includes(t.replace(/[^a-z]/g, '').slice(0, 4)));
  };
  $el.find('a[href]').each((_, a) => {
    const href = ($(a).attr('href') ?? '').trim();
    const lower = href.toLowerCase();
    if (lower.startsWith('mailto:')) {
      const e = normalizeEmail(href.slice(7).split('?')[0]);
      if (e && !person.email && ownsEmail(e)) person.email = e;
      return;
    }
    if (lower.startsWith('tel:')) {
      const p = formatPhone(decodeURIComponent(href.slice(4)), country);
      if (p && !person.phone) person.phone = p;
      return;
    }
    try {
      const prof = personalProfile(new URL(href, base));
      if (prof) assignProfile(person, prof.key, prof.url);
    } catch {
      /* ignore */
    }
  });
  const text = lines.join('\n');
  if (!person.email) person.email = extractEmailsFromText(text).find(ownsEmail);
  if (!person.phone) person.phone = extractPhonesFromText(text, country, 1)[0];

  // Without a job title or a personal link/email this is probably not a staff card.
  if (!person.title && !person.linkedin && !person.x && !person.email) return null;
  return person;
}

/** Finds people on team, about and contact pages, with the details printed next to each name. */
export function extractPeopleCards($: CheerioAPI, base: URL, country: CountryCode): ExtractedPerson[] {
  const candidates = new Set<El>();
  const consider = (el: El) => {
    let node = $(el);
    for (let depth = 0; depth < 6 && node.length; depth++) {
      const tag = (node.get(0) as { tagName?: string }).tagName?.toLowerCase() ?? '';
      if (SKIP_TAGS.has(tag)) return;
      const len = node.text().replace(/\s+/g, ' ').trim().length;
      if (len > 320) return;
      if (len >= 6 && linesOf($, node.get(0) as El).some((l) => isPersonName(cleanName(l)))) {
        candidates.add(node.get(0) as El);
        return;
      }
      node = node.parent();
    }
  };
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    if (/^(mailto|tel):/i.test(href)) return consider(a);
    try {
      if (personalProfile(new URL(href, base))) consider(a);
    } catch {
      /* ignore */
    }
  });
  $('[class]').each((_, el) => {
    if (!CARD_HINT.test($(el).attr('class') ?? '')) return;
    const len = $(el).text().replace(/\s+/g, ' ').trim().length;
    if (len >= 6 && len <= 320) candidates.add(el);
  });

  // Keep the innermost containers, and drop testimonials, blog authors and similar.
  const list = [...candidates].filter((el) => {
    for (const other of candidates) if (other !== el && $(el).find(other as never).length) return false;
    const classes = [$(el).attr('class') ?? '', ...$(el).parents().map((_, p) => $(p).attr('class') ?? '').get()].join(' ');
    return !NOT_STAFF.test(classes);
  });

  const out: ExtractedPerson[] = [];
  for (const el of list) {
    const p = parseCard($, el, base, country);
    if (p) out.push(p);
  }
  return out;
}

/** Combines duplicate mentions of the same person on a page. */
export function mergePeople(people: ExtractedPerson[]): ExtractedPerson[] {
  const byKey = new Map<string, ExtractedPerson>();
  for (const p of people) {
    const key = p.name.toLowerCase().replace(/^(dr|mr|mrs|ms|prof)\.?\s+/, '').replace(/[^a-z ]/g, '').trim();
    const cur = byKey.get(key);
    if (!cur) {
      byKey.set(key, { ...p, socials: p.socials ? { ...p.socials } : undefined });
      continue;
    }
    cur.title ??= p.title;
    cur.email ??= p.email;
    cur.phone ??= p.phone;
    cur.linkedin ??= p.linkedin;
    cur.x ??= p.x;
    if (p.socials) cur.socials = { ...p.socials, ...cur.socials };
  }
  return [...byKey.values()];
}
