import path from 'node:path';
import fs from 'node:fs';
import { run } from '../db';
import { config } from '../env';
import { logActivity } from '../repo/activity';
import { getCampaign, getStep } from '../repo/campaigns';
import {
  addSuppression,
  countSentSince,
  dueOutbox,
  getCompany,
  getContact,
  getMessage,
  isSuppressed,
  stopSequence,
  updateLead,
} from '../repo/leads';
import { getSettings, getState, senderReady, setState, type AppSettings } from '../repo/settings';
import type { Campaign, Lead } from '../types';
import { addMinutes, errorMessage, nowIso, parseClock, startOfZonedDayIso, truncate, zonedParts } from '../util';
import { composeForLead, templateVars } from '../mail/compose';
import { isPermanentRecipientFailure, sendEmail } from '../mail/mailer';

// Sends queued emails one at a time, inside the sending window, under daily caps.

export function withinSendingWindow(s: AppSettings, now = new Date()): boolean {
  const p = zonedParts(now, s.timezone);
  if (!s.send_days.includes(p.weekday)) return false;
  const minutes = p.hour * 60 + p.minute;
  const start = parseClock(s.send_window_start, 9 * 60);
  const end = parseClock(s.send_window_end, 18 * 60);
  return start <= end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

function setBlocked(reason: string | null) {
  const current = getState<string | null>('outbox_blocked', null);
  if (current === reason) return;
  setState('outbox_blocked', reason);
  if (reason) logActivity('email', `Outbox paused: ${reason}`, { level: 'warn' });
}

type SendResult = 'sent' | 'skipped' | 'deferred' | 'failed';

async function sendNext(lead: Lead, s: AppSettings, todayStart: string): Promise<SendResult> {
  const campaign = lead.campaign_id ? getCampaign(lead.campaign_id) : undefined;
  if (!campaign) {
    stopSequence(lead.id);
    return 'skipped';
  }
  if (!campaign.active) return 'deferred';
  if (countSentSince(todayStart, campaign.id) >= campaign.daily_limit) return 'deferred';
  const stepOrder = lead.next_step ?? 1;
  const step = getStep(campaign.id, stepOrder);
  if (!step) {
    stopSequence(lead.id);
    return 'skipped';
  }
  const contact = lead.primary_contact_id ? getContact(lead.primary_contact_id) : undefined;
  const company = getCompany(lead.company_id);
  if (!contact?.email || !company) {
    stopSequence(lead.id);
    return 'skipped';
  }
  if (isSuppressed(contact.email)) {
    stopSequence(lead.id);
    logActivity('email', `Skipped ${contact.email}: on the do-not-contact list.`, { leadId: lead.id });
    return 'skipped';
  }

  const existing = getMessage(lead.id, stepOrder);
  if (existing?.status === 'sent') {
    advance(lead, campaign, stepOrder);
    return 'skipped';
  }
  if (existing?.status === 'sending') {
    // A previous process died mid-send. Do not risk a duplicate email.
    run("UPDATE messages SET status = 'failed', error = ? WHERE id = ?", 'Interrupted during sending; not retried to avoid a duplicate', existing.id);
    stopSequence(lead.id);
    return 'skipped';
  }
  if (existing?.status === 'failed' && existing.attempts >= 3) {
    stopSequence(lead.id);
    return 'skipped';
  }

  const first = stepOrder > 1 ? getMessage(lead.id, 1) : undefined;
  const vars = templateVars(lead, company, contact, campaign, s);
  const email = composeForLead(step, vars, s, first?.subject);

  if (existing) {
    run("UPDATE messages SET status = 'sending', attempts = attempts + 1, subject = ?, body = ?, error = NULL WHERE id = ?", email.subject, email.text, existing.id);
  } else {
    run(
      "INSERT INTO messages (lead_id, campaign_id, step_order, to_email, subject, body, status, attempts) VALUES (?, ?, ?, ?, ?, ?, 'sending', 1)",
      lead.id,
      campaign.id,
      stepOrder,
      contact.email,
      email.subject,
      email.text,
    );
  }

  const unsubMailto = `<mailto:${s.reply_to || s.sender_email}?subject=unsubscribe>`;
  const headers: Record<string, string> = {
    'List-Unsubscribe': vars.unsubscribe_link ? `<${vars.unsubscribe_link.replace('/unsubscribe/', '/api/unsubscribe/')}>, ${unsubMailto}` : unsubMailto,
  };
  if (vars.unsubscribe_link) headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';

  const attachments: { filename: string; path: string }[] = [];
  if (campaign.attach_deck && campaign.deck_file && stepOrder === 1) {
    const file = path.resolve(config.uploadDir(), campaign.deck_file);
    if (fs.existsSync(file)) attachments.push({ filename: campaign.deck_file_name || 'deck.pdf', path: file });
  }

  try {
    const info = await sendEmail({
      from: { name: s.sender_name, address: s.sender_email },
      replyTo: s.reply_to || undefined,
      to: contact.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
      headers,
      inReplyTo: first?.smtp_message_id ?? undefined,
      references: first?.smtp_message_id ? [first.smtp_message_id] : undefined,
      attachments,
    });
    run(
      "UPDATE messages SET status = 'sent', sent_at = ?, smtp_message_id = ?, error = NULL WHERE lead_id = ? AND step_order = ?",
      nowIso(),
      info.messageId,
      lead.id,
      stepOrder,
    );
    advance(lead, campaign, stepOrder);
    logActivity('email', `Sent step ${stepOrder} of "${campaign.name}" to ${contact.email} (${company.name}).`, {
      level: 'success',
      leadId: lead.id,
      profileId: lead.profile_id,
    });
    return 'sent';
  } catch (err) {
    const msg = truncate(errorMessage(err), 300);
    run("UPDATE messages SET status = 'failed', error = ? WHERE lead_id = ? AND step_order = ?", msg, lead.id, stepOrder);
    if (isPermanentRecipientFailure(err)) {
      addSuppression(contact.email, 'bounced');
      stopSequence(lead.id, 'bounced');
      logActivity('email', `${contact.email} rejected by the mail server (${msg}); marked as bounced.`, { level: 'warn', leadId: lead.id });
    } else {
      const attempts = (existing?.attempts ?? 0) + 1;
      updateLead(lead.id, { next_send_at: addMinutes(new Date(), 30 * attempts).toISOString() });
      logActivity('email', `Sending to ${contact.email} failed (${msg}); will retry.`, { level: 'error', leadId: lead.id });
    }
    return 'failed';
  }
}

function advance(lead: Lead, campaign: Campaign, sentStep: number) {
  const next = getStep(campaign.id, sentStep + 1);
  updateLead(lead.id, {
    status: lead.status === 'qualified' ? 'contacted' : lead.status,
    last_contacted_at: nowIso(),
    next_step: next ? next.step_order : null,
    next_send_at: next ? addMinutes(new Date(), Math.max(1, next.delay_days) * 1440).toISOString() : null,
  });
}

/** Sends at most one email per call so messages are spaced out naturally. Returns true if one was sent. */
export async function processOutbox(): Promise<boolean> {
  const due = dueOutbox(25);
  if (!due.length) {
    setBlocked(null);
    return false;
  }
  const s = getSettings();
  if (!config.smtpConfigured()) {
    setBlocked('SMTP is not configured (set SMTP_HOST, SMTP_USER and SMTP_PASS).');
    return false;
  }
  if (!senderReady(s)) {
    setBlocked('Add your name, sender email and postal address in Settings.');
    return false;
  }
  setBlocked(null);
  if (!withinSendingWindow(s)) return false;
  const todayStart = startOfZonedDayIso(s.timezone);
  if (countSentSince(todayStart) >= s.global_daily_limit) return false;
  const nextAllowed = getState<string | null>('next_send_allowed_at', null);
  if (nextAllowed && nextAllowed > nowIso()) return false;

  for (const lead of due) {
    const result = await sendNext(lead, s, todayStart);
    if (result === 'sent') {
      const gap = Math.max(10, s.min_gap_seconds) * (0.75 + Math.random() * 0.75);
      setState('next_send_allowed_at', new Date(Date.now() + gap * 1000).toISOString());
      return true;
    }
    if (result === 'failed') return false;
  }
  return false;
}
