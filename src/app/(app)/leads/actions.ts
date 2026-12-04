'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkEmail } from '@/lib/agent/verify';
import { requireAuth } from '@/lib/auth';
import { run } from '@/lib/db';
import { formValues, type FormValues } from '@/lib/form';
import { enqueueLead } from '@/lib/outreach-rules';
import { logActivity } from '@/lib/repo/activity';
import { getCampaign } from '@/lib/repo/campaigns';
import {
  addSuppression,
  contactsForCompany,
  findContactByEmail,
  getCompany,
  getContact,
  getLead,
  isSuppressed,
  stopSequence,
  updateCompany,
  updateLead,
  upsertContact,
} from '@/lib/repo/leads';
import { getProfile } from '@/lib/repo/profiles';
import { nowIso } from '@/lib/util';

export interface FormState {
  error?: string;
  ok?: string;
  values?: FormValues;
}

function leadFrom(formData: FormData) {
  const lead = getLead(Number(formData.get('lead_id')));
  return lead;
}

function done(leadId: number) {
  revalidatePath('/', 'layout');
  redirect(`/leads/${leadId}`);
}

export async function startSequence(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const result = startSequenceFrom(formData);
  return { ...result, values: formValues(formData) };
}

function startSequenceFrom(formData: FormData): FormState {
  const lead = leadFrom(formData);
  if (!lead) return { error: 'Lead not found.' };
  const campaignId = Number(formData.get('campaign_id')) || lead.campaign_id || getProfile(lead.profile_id)?.campaign_id || 0;
  const campaign = getCampaign(campaignId);
  if (!campaign) return { error: 'Choose an outreach flow.' };
  const contact = lead.primary_contact_id ? getContact(lead.primary_contact_id) : undefined;
  if (!contact?.email) return { error: 'This lead has no email address to send to. Add one below.' };
  if (contact.email_status === 'invalid') return { error: 'The selected email address is invalid.' };
  if (isSuppressed(contact.email)) return { error: `${contact.email} is on the do-not-contact list.` };
  if (['replied', 'unsubscribed', 'bounced', 'do_not_contact'].includes(lead.status)) {
    return { error: 'This lead has replied, bounced or opted out. Start a sequence only for leads that have not.' };
  }
  if (lead.status === 'disqualified' || lead.status === 'pending') updateLead(lead.id, { status: 'qualified' });
  enqueueLead(lead.id, campaign.id);
  logActivity('email', `Queued ${contact.email} for "${campaign.name}" manually.`, { leadId: lead.id });
  done(lead.id);
  return {};
}

export async function stopLeadSequence(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (!lead) return;
  stopSequence(lead.id);
  done(lead.id);
}

export async function markReplied(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (!lead) return;
  stopSequence(lead.id, 'replied');
  logActivity('email', `Lead ${lead.id} marked as replied.`, { leadId: lead.id, level: 'success' });
  done(lead.id);
}

export async function doNotContact(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (!lead) return;
  for (const c of contactsForCompany(lead.company_id)) if (c.email) addSuppression(c.email, 'manual');
  stopSequence(lead.id, 'do_not_contact');
  done(lead.id);
}

export async function reanalyze(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (!lead) return;
  if (formData.get('recrawl') === '1') {
    const company = getCompany(lead.company_id);
    if (company?.website) updateCompany(company.id, { status: 'crawl', attempts: 0, next_attempt_at: null, error: null, people_status: null });
    else if (company) updateCompany(company.id, { people_status: null });
  }
  updateLead(lead.id, { status: 'pending', analyzed_at: null, next_step: null, next_send_at: null });
  done(lead.id);
}

export async function setPrimaryContact(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  const contact = getContact(Number(formData.get('contact_id')));
  if (!lead || !contact || contact.company_id !== lead.company_id) return;
  updateLead(lead.id, { primary_contact_id: contact.id });
  done(lead.id);
}

export async function addContact(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const result = await addContactFrom(formData);
  return { ...result, values: formValues(formData) };
}

async function addContactFrom(formData: FormData): Promise<FormState> {
  const lead = leadFrom(formData);
  if (!lead) return { error: 'Lead not found.' };
  const company = getCompany(lead.company_id);
  if (!company) return { error: 'Company not found.' };
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const name = String(formData.get('name') ?? '').trim().slice(0, 120);
  const title = String(formData.get('title') ?? '').trim().slice(0, 120);
  if (!email && !name) return { error: 'Enter at least a name or an email.' };
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email address does not look right.' };
    const owner = findContactByEmail(email);
    if (owner && owner.company_id !== company.id) return { error: 'That email already belongs to another company in your leads.' };
  }
  const check = email ? await checkEmail(email, { companyDomain: company.domain, source: 'published' }) : null;
  if (check?.status === 'invalid') return { error: `${email} failed verification: ${check.reason}.` };
  const id = upsertContact({
    company_id: company.id,
    name: name || null,
    title: title || null,
    email: email || undefined,
    email_source: email ? 'published' : undefined,
    email_status: check?.status,
    email_type: check?.type,
    email_evidence: email ? 'Added manually' : undefined,
    confidence: check?.confidence ?? 0,
    is_decision_maker: formData.get('decision_maker') === 'on' ? 1 : 0,
    source: 'manual',
  });
  if (!lead.primary_contact_id || formData.get('make_primary') === 'on') updateLead(lead.id, { primary_contact_id: id });
  done(lead.id);
  return {};
}

export async function deleteLead(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (lead) run('DELETE FROM leads WHERE id = ?', lead.id);
  revalidatePath('/', 'layout');
  redirect('/leads');
}

export async function markNotAFit(formData: FormData): Promise<void> {
  await requireAuth();
  const lead = leadFrom(formData);
  if (!lead) return;
  updateLead(lead.id, { status: 'disqualified', next_step: null, next_send_at: null, analyzed_at: nowIso() });
  done(lead.id);
}
