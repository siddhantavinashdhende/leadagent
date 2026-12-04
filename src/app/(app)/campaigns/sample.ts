import { SAMPLE_LEAD, templateVars } from '@/lib/mail/compose';
import type { AppSettings } from '@/lib/repo/settings';
import type { Campaign } from '@/lib/types';

export function sampleVarsFor(settings: AppSettings, campaign?: Campaign): Record<string, string> {
  const stub: Campaign = campaign ?? {
    id: 0, name: '', active: true, auto_send: true, daily_limit: 30, min_score: 60, allow_role_emails: true,
    allow_guessed_emails: false, deck_url: '', deck_file: null, deck_file_name: null, deck_public_id: null,
    attach_deck: false, calendar_url: '', created_at: '', updated_at: '',
  };
  const vars = templateVars(SAMPLE_LEAD.lead, SAMPLE_LEAD.company, SAMPLE_LEAD.contact, stub, settings);
  return {
    ...vars,
    sender_name: vars.sender_name || 'Your Name',
    sender_company: vars.sender_company || 'Your Company',
    sender_title: vars.sender_title || 'Founder',
    sample_email: SAMPLE_LEAD.contact.email,
  };
}
