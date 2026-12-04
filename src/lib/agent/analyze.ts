import { aiAvailable, analyzeWithAI, type CompanyAnalysis } from '../ai/claude';
import { logActivity } from '../repo/activity';
import {
  contactsForCompany,
  getCompany,
  leadsReadyForAnalysis,
  updateCompany,
  updateContact,
  updateLead,
  upsertContact,
} from '../repo/leads';
import { getProfile } from '../repo/profiles';
import { isTargetPerson } from '../roles';
import type { Company, Contact, Lead, Profile, SearchPlan } from '../types';
import { clamp, errorMessage, nowIso, truncate } from '../util';
import { inferEmailsFromPattern, peopleSearchConfigured, refreshLeadOutreach } from './people';
import { rulesPlan, sanitizePlan } from './plan';
import { checkEmail } from './verify';

// Scores each lead against its profile, verifies emails and picks the best contact.

async function verifyContacts(company: Company): Promise<Contact[]> {
  for (const c of contactsForCompany(company.id)) {
    if (!c.email || c.email_status) continue;
    const check = await checkEmail(c.email, { companyDomain: company.domain, source: c.email_source });
    updateContact(c.id, {
      email_status: check.status,
      email_type: check.type,
      confidence: check.confidence,
    });
  }
  return contactsForCompany(company.id);
}

// ---------------------------------------------------------------- scoring

function stems(term: string): string[] {
  return term
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3)
    .map((w) => (w.length > 6 ? w.slice(0, w.length - 2) : w));
}

function hits(text: string, terms: string[]): string[] {
  return terms.filter((t) => {
    const s = stems(t);
    return s.length > 0 && s.every((w) => text.includes(w));
  });
}

export function rulesScore(profile: Profile, plan: SearchPlan, company: Company, contacts: Contact[]): { score: number; reason: string } {
  const text = [company.name, company.category, company.industry, company.summary, company.address, company.city, company.page_text]
    .filter(Boolean)
    .join(' \n ')
    .toLowerCase();
  const negatives = hits(text, plan.negative_keywords);
  if (negatives.length) return { score: 10, reason: `Excluded keyword found: ${negatives.slice(0, 3).join(', ')}` };

  const reasons: string[] = [];
  let score = 0;
  const catHits = hits(text, profile.categories.length ? profile.categories : plan.positive_keywords.slice(0, 5));
  if (company.source === 'osm' || company.source === 'google_places') {
    // A map category counts fully only when it covers the whole category asked for:
    // a "jewelry" shop is not proof of a "jewellery manufacturer"; the website has to say so.
    const listing = `${company.category ?? ''} ${company.name}`.toLowerCase();
    const full = !profile.categories.length || hits(listing, profile.categories).length > 0 || catHits.length > 0;
    score += full ? 30 : 15;
    reasons.push(`listed as ${company.category ?? 'a matching business'} on maps${full ? '' : ', which only partly matches your category'}`);
  }
  if (catHits.length) {
    score += company.source === 'osm' || company.source === 'google_places' ? 15 : 40;
    reasons.push(`mentions ${catHits.slice(0, 2).join(', ')}`);
  }
  const kwHits = hits(text, plan.positive_keywords.filter((k) => !catHits.includes(k)));
  if (kwHits.length) {
    score += Math.min(20, kwHits.length * 6);
    reasons.push(`signals: ${kwHits.slice(0, 3).join(', ')}`);
  }
  if (profile.locations.length) {
    const locHit = profile.locations.find((loc) => {
      const city = loc.split(',')[0].trim().toLowerCase();
      return city.length >= 3 && text.includes(city);
    });
    if (locHit) {
      score += 20;
      reasons.push(`located in ${locHit}`);
    } else reasons.push('location not confirmed');
  } else score += 10;
  if (company.page_text) score += 5;
  if (contacts.some((c) => c.email && c.email_status !== 'invalid')) score += 5;
  if (company.phone) score += 3;
  return { score: clamp(score, 0, 100), reason: reasons.join('; ') || 'Few matching signals' };
}

// ---------------------------------------------------------------- analysis

function applyAiPeople(company: Company, analysis: CompanyAnalysis, contacts: Contact[], profile: Profile): void {
  const known = new Set(contacts.filter((c) => c.email).map((c) => c.email!.toLowerCase()));
  const text = (company.page_text ?? '').toLowerCase();
  const digits = text.replace(/[^0-9]/g, '');
  for (const p of analysis.people.slice(0, 20)) {
    const name = p.name.trim();
    // Guard against invented people: the name must literally appear in the researched text.
    if (!name || name.length > 80 || !text.includes(name.toLowerCase())) continue;
    const email = p.email.trim().toLowerCase();
    const phoneDigits = p.phone.replace(/[^0-9]/g, '');
    const title = p.title.trim() || null;
    upsertContact({
      company_id: company.id,
      name,
      title,
      email: email && known.has(email) ? email : undefined,
      phone: phoneDigits.length >= 7 && digits.includes(phoneDigits.slice(-7)) ? p.phone.trim() : null,
      phone_evidence: phoneDigits.length >= 7 ? company.website : null,
      is_decision_maker: p.is_decision_maker || isTargetPerson({ title, role: null }, profile) ? 1 : 0,
      profile_evidence: company.website,
      source: 'website',
    });
  }
}

async function analyzeLead(lead: Lead): Promise<void> {
  const profile = getProfile(lead.profile_id);
  const company = getCompany(lead.company_id);
  if (!profile || !company) return;
  const plan = profile.plan ?? sanitizePlan(rulesPlan(profile), profile);
  let contacts = await verifyContacts(company);

  let score: number;
  let reason: string;
  let opener: string | null = null;
  let preferEmail: string | null = null;
  let analysis: CompanyAnalysis | null = null;

  if (aiAvailable()) {
    analysis = await analyzeWithAI(profile, {
      name: company.name,
      website: company.website,
      category: company.category,
      address: company.address,
      city: company.city,
      source: company.source,
      emails: contacts.filter((c) => c.email && c.email_status !== 'invalid').map((c) => c.email!),
      phones: [company.phone, ...contacts.map((c) => c.phone)].filter((p): p is string => Boolean(p)),
      pageText: company.page_text ?? '',
    });
  }

  if (analysis) {
    score = analysis.is_real_business ? clamp(Math.round(analysis.fit_score), 0, 100) : Math.min(20, analysis.fit_score);
    reason = truncate(analysis.fit_reason || (analysis.is_real_business ? 'AI review' : 'Not an individual business'), 600);
    opener = analysis.personalized_opener.trim() || null;
    preferEmail = analysis.best_contact_email.trim().toLowerCase() || null;
    applyAiPeople(company, analysis, contacts, profile);
    const patch: Partial<Company> = {};
    if (analysis.company_summary) patch.summary = truncate(analysis.company_summary, 500);
    if (analysis.industry) patch.industry = truncate(analysis.industry, 80);
    if (!company.city && analysis.city) patch.city = truncate(analysis.city, 80);
    if (!company.country && analysis.country) patch.country = truncate(analysis.country, 80);
    const cleanName = analysis.company_name.trim();
    if (cleanName && cleanName.length <= 120 && company.source === 'web_search' && cleanName.toLowerCase() !== company.name.toLowerCase()) {
      patch.name = cleanName;
    }
    updateCompany(company.id, patch);
    contacts = contactsForCompany(company.id);
  } else {
    const r = rulesScore(profile, plan, company, contacts);
    score = r.score;
    reason = r.reason;
  }

  await inferEmailsFromPattern(getCompany(company.id) ?? company);
  const qualified = score >= profile.min_score;
  updateLead(lead.id, {
    status: qualified ? 'qualified' : 'disqualified',
    score,
    score_reason: reason,
    ai_opener: opener,
    analyzed_at: nowIso(),
  });

  // With a search provider or Hunter.io, look for founders, CFO, CTO… before choosing who to email.
  const fresh = getCompany(company.id) ?? company;
  const waitForPeople = qualified && peopleSearchConfigured() && fresh.people_status !== 'done';
  if (waitForPeople) updateCompany(company.id, { people_status: 'pending' });
  const { queued, contact } = refreshLeadOutreach(lead.id, { preferEmail, enqueue: !waitForPeople });

  const contactNote = contact?.email ? `${contact.email} (${contact.email_status})` : 'no usable email yet';
  const next = queued ? '; queued for outreach' : waitForPeople ? '; looking for decision makers next' : '';
  logActivity('analysis', `${company.name}: score ${score}/100, ${qualified ? 'qualified' : 'not a fit'}; ${contactNote}${next}.`, {
    profileId: profile.id,
    leadId: lead.id,
    level: qualified ? 'success' : 'info',
  });
}

export async function processAnalysisQueue(limit: number): Promise<number> {
  const leads = leadsReadyForAnalysis(limit);
  for (const lead of leads) {
    try {
      await analyzeLead(lead);
    } catch (err) {
      updateLead(lead.id, { status: 'disqualified', score_reason: `Analysis error: ${truncate(errorMessage(err), 200)}`, analyzed_at: nowIso() });
      logActivity('analysis', `Lead ${lead.id}: analysis failed (${errorMessage(err)}).`, { level: 'error', leadId: lead.id });
    }
  }
  return leads.length;
}
