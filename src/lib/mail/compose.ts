import { config, integrationStatus } from '../env';
import { displayFirstName, displayLastName } from '../names';
import type { AppSettings } from '../repo/settings';
import { signValue } from '../secret';
import type { Campaign, CampaignStep, Company, Contact, Lead } from '../types';
import { composeEmail, type ComposedEmail } from './template';

export function unsubscribeUrl(email: string): string | null {
  if (!integrationStatus().publicUrl) return null;
  return `${config.appUrl()}/unsubscribe/${signValue(email.toLowerCase())}`;
}

export function deckLink(campaign: Campaign): string {
  if (campaign.deck_url) return campaign.deck_url;
  if (campaign.deck_file && campaign.deck_public_id && integrationStatus().publicUrl) {
    return `${config.appUrl()}/deck/${campaign.deck_public_id}`;
  }
  return '';
}

export function templateVars(
  lead: Pick<Lead, 'ai_opener'>,
  company: Pick<Company, 'name' | 'website' | 'city' | 'category'>,
  contact: Pick<Contact, 'name' | 'title' | 'email'> | null,
  campaign: Campaign,
  s: AppSettings,
): Record<string, string> {
  return {
    first_name: displayFirstName(contact?.name),
    last_name: displayLastName(contact?.name),
    full_name: contact?.name ?? '',
    title: contact?.title ?? '',
    company: company.name,
    city: company.city ?? '',
    category: company.category ?? '',
    website: company.website ?? '',
    personalized_opener: lead.ai_opener ?? '',
    deck_link: deckLink(campaign),
    calendar_link: campaign.calendar_url,
    sender_name: s.sender_name,
    sender_title: s.sender_title,
    sender_company: s.sender_company,
    sender_email: s.sender_email,
    sender_website: s.sender_website,
    unsubscribe_link: contact?.email ? (unsubscribeUrl(contact.email) ?? '') : '',
  };
}

export function composeForLead(
  step: Pick<CampaignStep, 'subject' | 'body'>,
  vars: Record<string, string>,
  s: AppSettings,
  previousSubject?: string,
): ComposedEmail {
  const subjectTemplate = step.subject.trim() || (previousSubject ? `Re: ${previousSubject.replace(/^re:\s*/i, '')}` : '{{company}}');
  return composeEmail({
    subjectTemplate,
    bodyTemplate: step.body,
    vars,
    footerText: s.footer_text,
    postalLine: [s.sender_company, s.postal_address].filter(Boolean).join(' · '),
    unsubscribeUrl: vars.unsubscribe_link || null,
    unsubscribeMailto: `mailto:${s.reply_to || s.sender_email}?subject=unsubscribe`,
  });
}

/** Sample data for previews and test sends. */
export const SAMPLE_LEAD = {
  company: { name: 'Acme Dental Care', website: 'https://acmedental.example', city: 'Pune', category: 'Dentist' },
  contact: { name: 'Dr. Priya Kulkarni', title: 'Founder', email: 'priya@acmedental.example' },
  lead: { ai_opener: 'I noticed Acme Dental recently added same-day crowns at your FC Road clinic.' },
};
