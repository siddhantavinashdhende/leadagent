'use server';

import fs from 'node:fs';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import * as z from 'zod';
import { requireAuth } from '@/lib/auth';
import { STARTER_PLACEHOLDERS } from '@/lib/defaults';
import { config } from '@/lib/env';
import { formValues, type FormValues } from '@/lib/form';
import { SAMPLE_LEAD, composeForLead, templateVars } from '@/lib/mail/compose';
import { sendEmail } from '@/lib/mail/mailer';
import { unknownVariables } from '@/lib/mail/template';
import { contactAllowedByCampaign, enqueueLead } from '@/lib/outreach-rules';
import { all } from '@/lib/db';
import { logActivity } from '@/lib/repo/activity';
import { createCampaign, deleteCampaign, getCampaign, getSteps, setCampaignDeck, updateCampaign } from '@/lib/repo/campaigns';
import { getContact } from '@/lib/repo/leads';
import { getSettings, senderReady } from '@/lib/repo/settings';
import type { CampaignInput, StepInput } from '@/lib/types';
import { clamp, errorMessage, normalizeUrl, randomId } from '@/lib/util';

export interface FormState {
  error?: string;
  ok?: string;
  values?: FormValues;
}

const StepsSchema = z
  .array(
    z.object({
      delay_days: z.coerce.number().int().min(0).max(90),
      subject: z.string().max(200),
      body: z.string().min(1, 'Every email needs a body.').max(10_000),
    }),
  )
  .min(1)
  .max(6);

const DECK_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.key': 'application/vnd.apple.keynote' };
const MAX_DECK_BYTES = 10 * 1024 * 1024;

function int(value: FormDataEntryValue | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  return clamp(Number.isFinite(n) ? n : fallback, min, max);
}

function optionalUrl(value: FormDataEntryValue | null): string | null | false {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const url = normalizeUrl(raw);
  return url ?? false;
}

function parse(formData: FormData): { input: CampaignInput; steps: StepInput[] } | { error: string } {
  const name = String(formData.get('name') ?? '').trim().slice(0, 120);
  if (!name) return { error: 'Give this outreach flow a name.' };
  const calendar = optionalUrl(formData.get('calendar_url'));
  if (calendar === false) return { error: 'The calendar link is not a valid URL.' };
  const deck = optionalUrl(formData.get('deck_url'));
  if (deck === false) return { error: 'The deck link is not a valid URL.' };
  let stepsRaw: unknown;
  try {
    stepsRaw = JSON.parse(String(formData.get('steps') ?? '[]'));
  } catch {
    return { error: 'Could not read the email steps.' };
  }
  const steps = StepsSchema.safeParse(stepsRaw);
  if (!steps.success) return { error: steps.error.issues[0]?.message ?? 'Check the email steps.' };
  if (!steps.data[0].subject.trim()) return { error: 'The first email needs a subject.' };
  for (const [i, s] of steps.data.entries()) {
    const unknown = unknownVariables(`${s.subject}\n${s.body}`);
    if (unknown.length) return { error: `Email ${i + 1} uses unknown variable(s): ${unknown.map((u) => `{{${u}}}`).join(', ')}.` };
    if (STARTER_PLACEHOLDERS.test(s.body)) return { error: `Email ${i + 1} still has a [bracketed placeholder] from the starter template. Replace it with your own words.` };
  }
  const usesCalendar = steps.data.some((s) => s.body.includes('calendar_link'));
  if (usesCalendar && !calendar) return { error: 'Your emails use {{calendar_link}}, so add your booking link (Calendly, Cal.com, Google Calendar…).' };
  return {
    input: {
      name,
      active: formData.get('active') === 'on',
      auto_send: formData.get('auto_send') === 'on',
      daily_limit: int(formData.get('daily_limit'), 30, 1, 500),
      min_score: int(formData.get('min_score'), 60, 0, 100),
      allow_role_emails: formData.get('allow_role_emails') === 'on',
      allow_guessed_emails: formData.get('allow_guessed_emails') === 'on',
      deck_url: deck ?? '',
      attach_deck: formData.get('attach_deck') === 'on',
      calendar_url: calendar ?? '',
    },
    steps: steps.data.map((s, i) => ({ delay_days: i === 0 ? 0 : Math.max(1, s.delay_days), subject: s.subject.trim(), body: s.body.trim() })),
  };
}

async function storeDeck(campaignId: number, formData: FormData): Promise<string | null> {
  const existing = getCampaign(campaignId);
  const removeOld = () => {
    if (existing?.deck_file) fs.rmSync(path.resolve(config.uploadDir(), existing.deck_file), { force: true });
  };
  if (formData.get('remove_deck') === 'on') {
    removeOld();
    setCampaignDeck(campaignId, null, null);
  }
  const file = formData.get('deck_file');
  if (!(file instanceof File) || file.size === 0) return null;
  const ext = path.extname(file.name).toLowerCase();
  if (!DECK_TYPES[ext]) return 'The deck must be a PDF, PPT, PPTX or Keynote file.';
  if (file.size > MAX_DECK_BYTES) return 'The deck must be 10 MB or smaller.';
  const dir = path.resolve(config.uploadDir());
  fs.mkdirSync(dir, { recursive: true });
  const stored = `${randomId(12)}${ext}`;
  fs.writeFileSync(path.join(dir, stored), Buffer.from(await file.arrayBuffer()));
  removeOld();
  setCampaignDeck(campaignId, stored, file.name.slice(0, 120));
  return null;
}

export async function saveCampaign(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const parsed = parse(formData);
  if ('error' in parsed) return { error: parsed.error, values: formValues(formData) };
  const idRaw = Number(formData.get('id'));
  let id: number;
  if (idRaw && getCampaign(idRaw)) {
    id = idRaw;
    updateCampaign(id, parsed.input, parsed.steps);
  } else {
    id = createCampaign(parsed.input, parsed.steps);
  }
  const deckError = await storeDeck(id, formData);
  if (deckError) {
    revalidatePath('/', 'layout');
    return { error: `Saved, but the deck was not uploaded: ${deckError}`, values: formValues(formData) };
  }
  logActivity('system', `Saved outreach flow "${parsed.input.name}".`);
  revalidatePath('/', 'layout');
  redirect(`/campaigns/${id}?saved=1`);
}

export async function sendTestEmail(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const values = formValues(formData);
  const result = await sendTest(formData);
  return { ...result, values };
}

async function sendTest(formData: FormData): Promise<FormState> {
  const campaign = getCampaign(Number(formData.get('id')));
  if (!campaign) return { error: 'Outreach flow not found.' };
  const s = getSettings();
  if (!config.smtpConfigured()) return { error: 'Set SMTP_HOST, SMTP_USER and SMTP_PASS in .env first.' };
  if (!senderReady(s)) return { error: 'Add your name, sender email and postal address in Settings first.' };
  const to = String(formData.get('to') ?? '').trim() || s.sender_email;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { error: 'Enter a valid address to send the test to.' };
  const steps = getSteps(campaign.id);
  const stepOrder = int(formData.get('step'), 1, 1, steps.length || 1);
  const step = steps.find((x) => x.step_order === stepOrder);
  if (!step) return { error: 'This flow has no emails yet.' };
  const vars = templateVars(SAMPLE_LEAD.lead, SAMPLE_LEAD.company, { ...SAMPLE_LEAD.contact, email: to }, campaign, s);
  const firstSubject = stepOrder > 1 ? composeForLead(steps[0], vars, s).subject : undefined;
  const email = composeForLead(step, vars, s, firstSubject);
  try {
    await sendEmail({
      from: { name: s.sender_name, address: s.sender_email },
      replyTo: s.reply_to || undefined,
      to,
      subject: `[Test] ${email.subject}`,
      text: email.text,
      html: email.html,
    });
    return { ok: `Test email ${stepOrder} sent to ${to} using sample lead data.` };
  } catch (err) {
    return { error: `Sending failed: ${errorMessage(err)}` };
  }
}

/** Queues every qualified, not-yet-contacted lead of the linked ideal clients. */
export async function queueReadyLeads(formData: FormData): Promise<void> {
  await requireAuth();
  const campaign = getCampaign(Number(formData.get('id')));
  if (!campaign) return;
  const rows = all<{ id: number; score: number | null; primary_contact_id: number | null }>(
    `SELECT l.id, l.score, l.primary_contact_id FROM leads l JOIN profiles p ON p.id = l.profile_id
     WHERE p.campaign_id = ? AND l.status = 'qualified' AND l.next_step IS NULL AND l.primary_contact_id IS NOT NULL`,
    campaign.id,
  );
  let queued = 0;
  for (const r of rows) {
    if ((r.score ?? 0) < campaign.min_score) continue;
    if (!contactAllowedByCampaign(getContact(r.primary_contact_id!), campaign)) continue;
    enqueueLead(r.id, campaign.id);
    queued++;
  }
  logActivity('email', `Queued ${queued} ready lead(s) for "${campaign.name}".`);
  revalidatePath('/', 'layout');
}

export async function removeCampaign(formData: FormData): Promise<void> {
  await requireAuth();
  const campaign = getCampaign(Number(formData.get('id')));
  if (campaign) {
    if (campaign.deck_file) fs.rmSync(path.resolve(config.uploadDir(), campaign.deck_file), { force: true });
    deleteCampaign(campaign.id);
    logActivity('system', `Deleted outreach flow "${campaign.name}".`);
  }
  revalidatePath('/', 'layout');
  redirect('/campaigns');
}
