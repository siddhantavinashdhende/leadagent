import { config } from '../env';
import { detectPattern, renderPattern } from '../email-patterns';
import { contactAllowedByCampaign, enqueueLead } from '../outreach-rules';
import { logActivity } from '../repo/activity';
import { getCampaign } from '../repo/campaigns';
import {
  companiesNeedingPeople,
  contactsForCompany,
  emailDomain,
  findContactByEmail,
  getCompany,
  getLead,
  getMessage,
  isSuppressed,
  leadsForCompany,
  updateCompany,
  updateContact,
  updateLead,
  upsertContact,
} from '../repo/leads';
import { getProfile, profilesForCompany } from '../repo/profiles';
import { classifyRole, isTargetPerson, roleLabel, roleSearchTerms } from '../roles';
import type { Campaign, Company, Contact, Profile } from '../types';
import { errorMessage, nowIso, truncate } from '../util';
import { FREEMAIL_DOMAINS, sameOrganizationDomain } from './domains';
import { hunterAvailable, hunterDomainSearch, hunterEmailFinder, hunterEmailStatus, type HunterPerson } from './sources/hunter';
import { parseLinkedInResult, parseXResult, webSearch } from './sources/search';
import { checkEmail } from './verify';

// Finds the people to contact at each qualified company: founders, CEO, CFO, CTO, managers…
// with their email, phone and social profiles, then chooses who to email.

export function peopleSearchConfigured(): boolean {
  return Boolean(config.searchProvider() || config.hunterApiKey());
}

// ---------------------------------------------------------------- choosing who to email

const STATUS_RANK: Record<string, number> = { verified: 40, valid: 30, guessed: 10, risky: 5 };

/**
 * Picks the best person to email. Wanted roles come first, then email quality.
 * Only people the campaign allows are considered when a campaign is given.
 */
export function pickPrimaryContact(
  contacts: Contact[],
  opts: { profile?: Profile | null; campaign?: Campaign | null; preferEmail?: string | null } = {},
): Contact | null {
  const usable = contacts.filter((c) => c.email && c.email_status && c.email_status !== 'invalid' && !isSuppressed(c.email));
  const allowed = opts.campaign ? usable.filter((c) => contactAllowedByCampaign(c, opts.campaign!)) : usable;
  const pool = allowed.length ? allowed : usable;
  let best: Contact | null = null;
  let bestScore = -1;
  for (const c of pool) {
    let s = STATUS_RANK[c.email_status ?? ''] ?? 0;
    if (opts.profile && isTargetPerson(c, opts.profile)) s += 30;
    else if (c.is_decision_maker) s += 10;
    s += Math.round((c.role_rank ?? 0) / 10);
    if (c.email_type === 'personal') s += 10;
    if (c.name) s += 5;
    if (opts.preferEmail && c.email === opts.preferEmail) s += 8;
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return best;
}

/** Sets the lead's recipient and queues it when the linked campaign sends automatically. */
export function refreshLeadOutreach(
  leadId: number,
  opts: { preferEmail?: string | null; enqueue?: boolean } = {},
): { queued: boolean; contact: Contact | null } {
  const preferEmail = opts.preferEmail;
  const lead = getLead(leadId);
  if (!lead) return { queued: false, contact: null };
  const profile = getProfile(lead.profile_id);
  const campaign = profile?.campaign_id ? getCampaign(profile.campaign_id) : undefined;
  const contact = pickPrimaryContact(contactsForCompany(lead.company_id), { profile, campaign, preferEmail });
  updateLead(lead.id, { primary_contact_id: contact?.id ?? null });
  if (opts.enqueue === false || lead.status !== 'qualified' || lead.next_step !== null || getMessage(lead.id, 1)) return { queued: false, contact };
  if (campaign?.active && campaign.auto_send && (lead.score ?? 0) >= campaign.min_score && contactAllowedByCampaign(contact, campaign)) {
    enqueueLead(lead.id, campaign.id);
    return { queued: true, contact };
  }
  if (campaign) updateLead(lead.id, { campaign_id: campaign.id });
  return { queued: false, contact };
}


// ---------------------------------------------------------------- email guesses

/** Fills missing emails for senior people from the company's address format. Marked as guesses. */
export async function inferEmailsFromPattern(company: Company): Promise<number> {
  const contacts = contactsForCompany(company.id);
  let template = company.email_pattern;
  let domain = company.domain;
  if (!template) {
    const pairs = contacts
      .filter((c) => c.name && c.email && c.email_type === 'personal' && c.email_source === 'published' && sameOrganizationDomain(emailDomain(c.email), company.domain))
      .map((c) => ({ name: c.name!, email: c.email! }));
    template = detectPattern(pairs);
    if (template) {
      domain = emailDomain(pairs[0].email);
      updateCompany(company.id, { email_pattern: template });
    }
  }
  if (!template || !domain || FREEMAIL_DOMAINS.has(domain)) return 0;
  let added = 0;
  for (const c of contacts) {
    if (c.email || !c.name || (c.role_rank < 50 && !c.is_decision_maker)) continue;
    const guess = renderPattern(template, c.name, domain);
    if (!guess || findContactByEmail(guess)) continue;
    const check = await checkEmail(guess, { companyDomain: company.domain, source: 'inferred' });
    if (check.status === 'invalid') continue;
    updateContact(c.id, {
      email: guess,
      email_source: 'inferred',
      email_status: check.status,
      email_type: check.type,
      confidence: check.confidence,
      email_evidence: `Company email format ${template}`,
    });
    added++;
  }
  return added;
}

// ---------------------------------------------------------------- search helpers

const GENERIC = new Set(['the', 'and', 'of', 'pvt', 'ltd', 'llp', 'llc', 'inc', 'co', 'company', 'private', 'limited', 'group', 'corp', 'corporation']);

function tokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !GENERIC.has(t));
}

/** Company name without legal suffixes, for search queries. */
export function searchableName(name: string): string {
  return name.replace(/\b(pvt\.?|private|ltd\.?|limited|llp|llc|inc\.?|corp\.?)\b/gi, '').replace(/[(),.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Whether a search result is about this company (protects against same-name strangers). */
export function mentionsCompany(text: string, company: Pick<Company, 'name' | 'domain'>): boolean {
  const t = text.toLowerCase();
  const compact = t.replace(/[^a-z0-9]/g, '');
  const label = company.domain?.split('.')[0].replace(/-/g, '');
  if (label && label.length >= 4 && compact.includes(label)) return true;
  const toks = tokens(company.name);
  if (!toks.length) return false;
  if (toks.length >= 2 && compact.includes(toks.join(''))) return true;
  return toks.filter((tok) => t.includes(tok)).length >= Math.min(2, toks.length);
}

function titleFromSnippet(snippet: string): string | null {
  const m = /(?:^|[.·|•]\s*)([A-Z][A-Za-z&,/\- ]{1,60}?)\s+(?:at|@)\s+[A-Z]/.exec(snippet);
  if (m && classifyRole(m[1]).role) return m[1].trim();
  return null;
}

async function saveHunterPerson(company: Company, p: HunterPerson): Promise<void> {
  const name = [p.firstName, p.lastName].filter(Boolean).join(' ') || null;
  let email = p.email;
  let status = email ? hunterEmailStatus(p) : null;
  let type: 'personal' | 'role' | null = null;
  let confidence = p.confidence;
  if (email && status !== 'invalid') {
    const check = await checkEmail(email, { companyDomain: company.domain, source: p.sourceUrl ? 'directory' : 'inferred' });
    type = check.type;
    if (check.status === 'invalid') status = 'invalid';
    confidence = Math.max(confidence, check.confidence);
  }
  if (status === 'invalid') email = null;
  if (!name && !email) return;
  upsertContact({
    company_id: company.id,
    name,
    title: p.position,
    email: email ?? undefined,
    email_source: email ? (p.sourceUrl ? 'directory' : 'inferred') : undefined,
    email_status: email ? status : undefined,
    email_type: email ? type : undefined,
    email_evidence: email ? (p.sourceUrl ?? `Hunter.io, ${p.confidence}% confidence`) : undefined,
    confidence: email ? confidence : undefined,
    phone: p.phone,
    phone_evidence: p.phone ? 'Hunter.io' : null,
    linkedin_url: p.linkedin,
    x_url: p.x,
    profile_evidence: p.sourceUrl ?? 'Hunter.io',
    source: 'hunter',
  });
}

// ---------------------------------------------------------------- the step

async function findPeople(company: Company): Promise<string> {
  const profiles = profilesForCompany(company.id);
  const roles = [...new Set(profiles.flatMap((p) => p.target_roles))];
  const titles = [...new Set(profiles.flatMap((p) => p.job_titles))];
  const wanted = (c: Contact) => profiles.some((p) => isTargetPerson(c, p));
  const notes: string[] = [];

  // 1. Hunter.io: named staff with positions, emails, phones and profiles.
  if (hunterAvailable() && company.domain && !FREEMAIL_DOMAINS.has(company.domain)) {
    const result = await hunterDomainSearch(company.domain);
    if (result) {
      updateCompany(company.id, {
        ...(result.pattern ? { email_pattern: result.pattern } : {}),
        accept_all: result.acceptAll ? 1 : 0,
      });
      for (const p of result.people) await saveHunterPerson(company, p);
      if (result.people.length) notes.push(`${result.people.length} from Hunter.io`);
    }
  }

  // 2. LinkedIn: public search results for the wanted roles at this company.
  if (config.searchProvider()) {
    const terms = roleSearchTerms(roles.length ? roles : ['founder', 'owner', 'ceo'], titles, 6);
    const query = `site:linkedin.com/in "${searchableName(company.name)}" (${terms.map((t) => `"${t}"`).join(' OR ')})`;
    const results = await webSearch(query, 1);
    let found = 0;
    for (const r of results) {
      const parsed = parseLinkedInResult(r);
      if (!parsed || parsed.kind !== 'person') continue;
      if (!mentionsCompany(`${parsed.company ?? ''} ${r.title} ${r.snippet}`, company)) continue;
      const title = parsed.title ?? titleFromSnippet(r.snippet);
      upsertContact({
        company_id: company.id,
        name: parsed.name,
        title,
        linkedin_url: parsed.url,
        profile_evidence: parsed.url,
        source: 'linkedin',
      });
      found++;
    }
    if (found) notes.push(`${found} from LinkedIn results`);
  }

  // 3. Emails for the most senior wanted people: Hunter's finder first, then the company's format.
  const targets = () =>
    contactsForCompany(company.id)
      .filter((c) => c.name && wanted(c))
      .sort((a, b) => b.role_rank - a.role_rank);
  if (company.domain && !FREEMAIL_DOMAINS.has(company.domain)) {
    for (const c of targets().slice(0, 2)) {
      if (c.email && c.email_status !== 'guessed') continue;
      if (!hunterAvailable()) break;
      const found = await hunterEmailFinder(company.domain, c.name!);
      if (found?.email) await saveHunterPerson(company, { ...found, firstName: found.firstName ?? c.name, lastName: found.firstName ? found.lastName : null });
    }
  }
  const guessed = await inferEmailsFromPattern(getCompany(company.id) ?? company);
  if (guessed) notes.push(`${guessed} email${guessed === 1 ? '' : 's'} from the company's format`);

  // 4. X profiles for the top two wanted people.
  if (config.searchProvider()) {
    for (const c of targets().filter((t) => !t.x_url).slice(0, 2)) {
      const results = await webSearch(`site:x.com "${c.name}"`, 1);
      for (const r of results) {
        const x = parseXResult(r);
        if (!x) continue;
        const nameOk = tokens(c.name!).every((t) => `${x.name} ${x.handle}`.toLowerCase().includes(t) || t.length < 4);
        if (nameOk && mentionsCompany(`${r.title} ${r.snippet} ${x.website ?? ''}`, company)) {
          updateContact(c.id, { x_url: x.url });
          break;
        }
      }
    }
  }

  // 5. Verify anything new that has not been checked yet.
  for (const c of contactsForCompany(company.id)) {
    if (!c.email || c.email_status) continue;
    const check = await checkEmail(c.email, { companyDomain: company.domain, source: c.email_source });
    updateContact(c.id, { email_status: check.status, email_type: check.type, confidence: check.confidence });
  }

  const people = contactsForCompany(company.id).filter((c) => c.name);
  const roleNames = [...new Set(people.map((p) => roleLabel(p.role)).filter(Boolean))].slice(0, 4);
  return `${people.length} named ${people.length === 1 ? 'person' : 'people'}${roleNames.length ? ` (${roleNames.join(', ')})` : ''}${notes.length ? `; ${notes.join(', ')}` : ''}`;
}

export async function processPeopleQueue(limit: number): Promise<number> {
  const companies = companiesNeedingPeople(limit);
  for (const company of companies) {
    let summary: string;
    try {
      summary = await findPeople(company);
    } catch (err) {
      summary = `people search failed (${truncate(errorMessage(err), 160)})`;
    }
    updateCompany(company.id, { people_status: 'done', people_searched_at: nowIso() });
    const queued: string[] = [];
    for (const lead of leadsForCompany(company.id)) {
      const r = refreshLeadOutreach(lead.id);
      if (r.queued && r.contact?.email) queued.push(r.contact.email);
    }
    logActivity('analysis', `${company.name}: ${summary}.${queued.length ? ` Queued email to ${queued.join(', ')}.` : ''}`, {
      level: queued.length ? 'success' : 'info',
    });
  }
  return companies.length;
}
