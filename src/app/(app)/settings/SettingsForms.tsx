'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { Field, Input, Notice, Textarea } from '@/components/ui';
import { formDefaults } from '@/lib/form';
import type { AppSettings } from '@/lib/repo/settings';
import { addSuppressionAction, saveSettingsAction, sendSettingsTest, type FormState } from './actions';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function SettingsForm({ settings }: { settings: AppSettings }) {
  const [state, action] = useActionState<FormState, FormData>(saveSettingsAction, {});
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-6">
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="good">{state.ok}</Notice> : null}

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-semibold text-ink">Who emails come from</legend>
        <Field label="Your name" htmlFor="sender_name">
          <Input id="sender_name" name="sender_name" defaultValue={d.text('sender_name', settings.sender_name)} autoComplete="name" />
        </Field>
        <Field label="Sender email" htmlFor="sender_email" hint="Must be the mailbox your SMTP account sends from.">
          <Input id="sender_email" name="sender_email" type="email" defaultValue={d.text('sender_email', settings.sender_email)} autoComplete="email" />
        </Field>
        <Field label="Your title" htmlFor="sender_title">
          <Input id="sender_title" name="sender_title" defaultValue={d.text('sender_title', settings.sender_title)} />
        </Field>
        <Field label="Your company" htmlFor="sender_company">
          <Input id="sender_company" name="sender_company" defaultValue={d.text('sender_company', settings.sender_company)} autoComplete="organization" />
        </Field>
        <Field label="Your website" htmlFor="sender_website">
          <Input id="sender_website" name="sender_website" defaultValue={d.text('sender_website', settings.sender_website)} inputMode="url" />
        </Field>
        <Field label="Reply-to (optional)" htmlFor="reply_to" hint="Where replies should go, if different.">
          <Input id="reply_to" name="reply_to" type="email" defaultValue={d.text('reply_to', settings.reply_to)} />
        </Field>
        <Field label="Postal address" htmlFor="postal_address" hint="Required by anti-spam laws (e.g. CAN-SPAM); shown in every email footer." className="sm:col-span-2">
          <Input id="postal_address" name="postal_address" defaultValue={d.text('postal_address', settings.postal_address)} autoComplete="street-address" />
        </Field>
        <Field label="Footer note" htmlFor="footer_text" hint="Shown above the unsubscribe line in every email." className="sm:col-span-2">
          <Textarea id="footer_text" name="footer_text" rows={2} defaultValue={d.text('footer_text', settings.footer_text)} />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 border-t border-hairline pt-5 sm:grid-cols-2">
        <legend className="mb-3 pt-5 text-sm font-semibold text-ink">When and how much to send</legend>
        <Field label="Time zone" htmlFor="timezone" hint="IANA name, e.g. Asia/Kolkata.">
          <Input id="timezone" name="timezone" defaultValue={d.text('timezone', settings.timezone)} list="tz-list" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Send from" htmlFor="send_window_start">
            <Input id="send_window_start" name="send_window_start" type="time" defaultValue={d.text('send_window_start', settings.send_window_start)} />
          </Field>
          <Field label="Until" htmlFor="send_window_end">
            <Input id="send_window_end" name="send_window_end" type="time" defaultValue={d.text('send_window_end', settings.send_window_end)} />
          </Field>
        </div>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium text-ink">Sending days</legend>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((day, i) => (
              <label key={day} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-hairline px-2.5 py-1.5 text-sm text-ink has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                <input type="checkbox" name="send_days" value={i} defaultChecked={d.has('send_days', i, settings.send_days.includes(i))} className="h-3.5 w-3.5 accent-[var(--accent-strong)]" />
                {day}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Max emails per day (all flows)" htmlFor="global_daily_limit" hint="Keep new mailboxes under 30–50 per day.">
          <Input id="global_daily_limit" name="global_daily_limit" type="number" min={1} max={2000} defaultValue={d.text('global_daily_limit', settings.global_daily_limit)} />
        </Field>
        <Field label="Seconds between emails" htmlFor="min_gap_seconds" hint="Randomized ±25–50% so sending looks natural.">
          <Input id="min_gap_seconds" name="min_gap_seconds" type="number" min={10} max={3600} defaultValue={d.text('min_gap_seconds', settings.min_gap_seconds)} />
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 border-t border-hairline pt-5 sm:grid-cols-2">
        <legend className="mb-3 pt-5 text-sm font-semibold text-ink">Research</legend>
        <Field label="Default country for phone numbers" htmlFor="default_country" hint="Two-letter code used to read local numbers, e.g. IN.">
          <Input id="default_country" name="default_country" defaultValue={d.text('default_country', settings.default_country)} maxLength={2} className="uppercase" />
        </Field>
        <Field label="Crawler user agent (advanced)" htmlFor="crawler_user_agent" hint="Leave empty to identify as LeadAgentBot with your website or email.">
          <Input id="crawler_user_agent" name="crawler_user_agent" defaultValue={d.text('crawler_user_agent', settings.crawler_user_agent)} />
        </Field>
      </fieldset>

      <datalist id="tz-list">
        {['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'].map((tz) => (
          <option key={tz} value={tz} />
        ))}
      </datalist>

      <div className="border-t border-hairline pt-5">
        <SubmitButton pendingText="Saving…">Save settings</SubmitButton>
      </div>
    </form>
  );
}

export function SmtpTestForm() {
  const [state, action] = useActionState<FormState>(sendSettingsTest, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="good">{state.ok}</Notice> : null}
      <div>
        <SubmitButton variant="secondary" size="sm" pendingText="Sending…">
          Send a test email to yourself
        </SubmitButton>
      </div>
    </form>
  );
}

export function SuppressionForm() {
  const [state, action] = useActionState<FormState, FormData>(addSuppressionAction, {});
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-2">
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input name="value" defaultValue={d.text('value', '')} placeholder="name@company.com or @competitor.com" aria-label="Email or domain to block" />
        <SubmitButton variant="secondary" pendingText="Adding…">
          Block
        </SubmitButton>
      </div>
    </form>
  );
}
