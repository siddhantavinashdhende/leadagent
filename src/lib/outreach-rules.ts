import { updateLead } from './repo/leads';
import type { Campaign, Contact } from './types';
import { nowIso } from './util';

/** Whether a campaign's settings allow emailing this contact automatically. */
export function contactAllowedByCampaign(contact: Contact | null | undefined, campaign: Campaign): boolean {
  if (!contact?.email || !contact.email_status) return false;
  if (contact.email_status === 'invalid' || contact.email_status === 'risky') return false;
  if (contact.email_status === 'guessed' && !campaign.allow_guessed_emails) return false;
  if (contact.email_type === 'role' && !campaign.allow_role_emails) return false;
  return true;
}

/** Puts a lead into a campaign's outbox; step 1 goes out at the next allowed slot. */
export function enqueueLead(leadId: number, campaignId: number): void {
  updateLead(leadId, { campaign_id: campaignId, next_step: 1, next_send_at: nowIso() });
}
