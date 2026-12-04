'use server';

import { revalidatePath } from 'next/cache';
import { requireAuth } from '@/lib/auth';
import { config } from '@/lib/env';
import { formValues, type FormValues } from '@/lib/form';
import { sendEmail } from '@/lib/mail/mailer';
import { logActivity } from '@/lib/repo/activity';
import { addSuppression, removeSuppression } from '@/lib/repo/leads';
import { getSettings, saveSettings, senderReady, type AppSettings } from '@/lib/repo/settings';
import { clamp, errorMessage, isValidTimeZone, normalizeUrl, parseClock } from '@/lib/util';

export interface FormState {
  error?: string;
  ok?: string;
  values?: FormValues;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function saveSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const result = saveSettingsFrom(formData);
  return result.error ? { ...result, values: formValues(formData) } : result;
}

function saveSettingsFrom(formData: FormData): FormState {
  const text = (k: string, max = 300) => String(formData.get(k) ?? '').trim().slice(0, max);
  const num = (k: string, fallback: number, min: number, max: number) => {
    const n = Number.parseInt(String(formData.get(k) ?? ''), 10);
    return clamp(Number.isFinite(n) ? n : fallback, min, max);
  };
  const sender_email = text('sender_email', 200).toLowerCase();
  const reply_to = text('reply_to', 200).toLowerCase();
  if (sender_email && !EMAIL.test(sender_email)) return { error: 'Sender email does not look right.' };
  if (reply_to && !EMAIL.test(reply_to)) return { error: 'Reply-to email does not look right.' };
  const timezone = text('timezone', 80);
  if (!isValidTimeZone(timezone)) return { error: `Unknown time zone "${timezone}". Use a name like Asia/Kolkata or America/New_York.` };
  const start = text('send_window_start', 5);
  const end = text('send_window_end', 5);
  if (parseClock(start, -1) < 0 || parseClock(end, -1) < 0) return { error: 'Sending hours must look like 09:00.' };
  const days = formData.getAll('send_days').map(Number).filter((d) => d >= 0 && d <= 6);
  if (!days.length) return { error: 'Pick at least one sending day.' };
  const country = text('default_country', 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return { error: 'Default country must be a two-letter code such as IN or US.' };
  const website = text('sender_website', 200);
  const patch: Partial<AppSettings> = {
    sender_name: text('sender_name', 120),
    sender_email,
    sender_title: text('sender_title', 120),
    sender_company: text('sender_company', 120),
    sender_website: website ? (normalizeUrl(website) ?? '') : '',
    reply_to,
    postal_address: text('postal_address', 300),
    footer_text: text('footer_text', 600),
    timezone,
    send_window_start: start,
    send_window_end: end,
    send_days: days,
    global_daily_limit: num('global_daily_limit', 40, 1, 2000),
    min_gap_seconds: num('min_gap_seconds', 120, 10, 3600),
    default_country: country,
    crawler_user_agent: text('crawler_user_agent', 200),
  };
  saveSettings(patch);
  revalidatePath('/', 'layout');
  return { ok: senderReady({ ...getSettings(), ...patch }) ? 'Settings saved.' : 'Saved. Add your name, sender email and postal address before emails can go out.' };
}

export async function sendSettingsTest(_prev: FormState): Promise<FormState> {
  await requireAuth();
  const s = getSettings();
  if (!config.smtpConfigured()) return { error: 'Set SMTP_HOST, SMTP_USER and SMTP_PASS in .env and restart the app.' };
  if (!s.sender_email) return { error: 'Save a sender email first.' };
  try {
    await sendEmail({
      from: { name: s.sender_name || 'Lead Agent', address: s.sender_email },
      to: s.sender_email,
      subject: 'Lead Agent: SMTP test',
      text: 'Your SMTP settings work. The agent can send outreach emails from this address.',
      html: '<p>Your SMTP settings work. The agent can send outreach emails from this address.</p>',
    });
    return { ok: `Test email sent to ${s.sender_email}.` };
  } catch (err) {
    return { error: `SMTP test failed: ${errorMessage(err)}` };
  }
}

export async function addSuppressionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const result = addSuppressionFrom(formData);
  return result.error ? { ...result, values: formValues(formData) } : result;
}

function addSuppressionFrom(formData: FormData): FormState {
  const raw = String(formData.get('value') ?? '').trim().toLowerCase();
  const values = raw.split(/[\s,;]+/).filter(Boolean);
  if (!values.length) return { error: 'Enter an email address or a domain such as @example.com.' };
  for (const v of values) {
    const value = v.includes('@') ? v : `@${v}`;
    if (!/^[^\s@]*@[a-z0-9.-]+\.[a-z]{2,}$/.test(value)) return { error: `"${v}" is not an email or domain.` };
  }
  for (const v of values) addSuppression(v.includes('@') ? v : `@${v}`, 'manual');
  logActivity('system', `Added ${values.length} entr${values.length === 1 ? 'y' : 'ies'} to the do-not-contact list.`);
  revalidatePath('/settings');
  return { ok: 'Added.' };
}

export async function removeSuppressionAction(formData: FormData): Promise<void> {
  await requireAuth();
  removeSuppression(Number(formData.get('id')));
  revalidatePath('/settings');
}
