'use client';

import { useActionState, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Button, Checkbox, Field, Input, Notice, Select, Textarea, cx } from '@/components/ui';
import { formDefaults } from '@/lib/form';
import { TEMPLATE_VARIABLES, renderTemplate } from '@/lib/mail/template';
import type { Campaign, StepInput } from '@/lib/types';
import { saveCampaign, type FormState } from './actions';

type Target = { step: number; field: 'subject' | 'body' } | null;

export function CampaignForm({
  campaign,
  steps: initialSteps,
  sampleVars,
}: {
  campaign?: Campaign;
  steps: StepInput[];
  sampleVars: Record<string, string>;
}) {
  const [state, action] = useActionState<FormState, FormData>(saveCampaign, {});
  const [steps, setSteps] = useState<StepInput[]>(initialSteps);
  const [calendar, setCalendar] = useState(campaign?.calendar_url ?? '');
  const [deckUrl, setDeckUrl] = useState(campaign?.deck_url ?? '');
  const [previewStep, setPreviewStep] = useState(0);
  const d = formDefaults(state.values);
  const target = useRef<Target>(null);
  const fieldRefs = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());

  const update = (i: number, patch: Partial<StepInput>) => setSteps((all) => all.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const insertVariable = (key: string) => {
    const t = target.current ?? { step: Math.min(previewStep, steps.length - 1), field: 'body' as const };
    const el = fieldRefs.current.get(`${t.step}:${t.field}`);
    const token = `{{${key}}}`;
    const current = steps[t.step]?.[t.field] ?? '';
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    update(t.step, { [t.field]: current.slice(0, start) + token + current.slice(end) } as Partial<StepInput>);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const vars = useMemo(
    () => ({
      ...sampleVars,
      calendar_link: calendar || '(your calendar link)',
      deck_link: deckUrl || sampleVars.deck_link || '(your deck link)',
    }),
    [sampleVars, calendar, deckUrl],
  );
  const shown = steps[Math.min(previewStep, steps.length - 1)];
  const previewSubject = shown
    ? shown.subject.trim()
      ? renderTemplate(shown.subject, vars)
      : `Re: ${renderTemplate(steps[0]?.subject ?? '', vars)}`
    : '';
  const previewBody = shown ? renderTemplate(shown.body, vars).replace(/\n{3,}/g, '\n\n').trim() : '';

  return (
    <form action={action} className="flex flex-col gap-6">
      {campaign ? <input type="hidden" name="id" value={campaign.id} /> : null}
      <input type="hidden" name="steps" value={JSON.stringify(steps)} />
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="name" className="sm:col-span-2">
          <Input id="name" name="name" defaultValue={d.text('name', campaign?.name)} required maxLength={120} placeholder="Dental clinics intro" />
        </Field>
        <Field label="Calendar booking link" htmlFor="calendar_url" hint="Calendly, Cal.com, Google Calendar appointment page, etc. Used as {{calendar_link}}.">
          <Input id="calendar_url" name="calendar_url" type="url" inputMode="url" value={calendar} onChange={(e) => setCalendar(e.target.value)} placeholder="https://cal.com/you/intro" />
        </Field>
        <Field label="Deck link" htmlFor="deck_url" hint="A shareable link to your deck. Used as {{deck_link}}. Links are better for deliverability than attachments.">
          <Input id="deck_url" name="deck_url" type="url" inputMode="url" value={deckUrl} onChange={(e) => setDeckUrl(e.target.value)} placeholder="https://drive.google.com/…" />
        </Field>
        <Field
          label="Or upload the deck"
          htmlFor="deck_file"
          hint={
            campaign?.deck_file_name
              ? `Current file: ${campaign.deck_file_name}. With no deck link, {{deck_link}} points to this file when APP_URL is public.`
              : 'PDF, PPT, PPTX or Keynote, up to 10 MB.'
          }
        >
          <Input id="deck_file" name="deck_file" type="file" accept=".pdf,.ppt,.pptx,.key" className="h-auto py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-2.5 file:py-1 file:text-sm file:text-ink" />
        </Field>
        <div className="flex flex-col justify-end gap-3">
          <Checkbox name="attach_deck" defaultChecked={d.checked('attach_deck', campaign?.attach_deck ?? false)} label="Attach the uploaded deck to the first email" hint="Attachments in cold email can hurt inbox placement." />
          {campaign?.deck_file ? <Checkbox name="remove_deck" defaultChecked={d.checked('remove_deck', false)} label="Remove the uploaded deck" /> : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="flex flex-col gap-4 lg:col-span-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">Emails</h3>
            <Button
              type="button"
              size="sm"
              disabled={steps.length >= 6}
              onClick={() => {
                setSteps((all) => [...all, { delay_days: 3, subject: '', body: 'Hi {{first_name|there}},\n\n\n\n{{sender_name}}' }]);
                setPreviewStep(steps.length);
              }}
            >
              <Icon name="plus" className="h-3.5 w-3.5" /> Add follow-up
            </Button>
          </div>
          {steps.map((step, i) => (
            <div key={i} className={cx('rounded-lg border p-3 sm:p-4', previewStep === i ? 'border-accent/60' : 'border-hairline')} onFocus={() => setPreviewStep(i)}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium text-ink">{i === 0 ? 'Email 1 · introduction' : `Email ${i + 1} · follow-up`}</p>
                <div className="flex items-center gap-2">
                  {i > 0 ? (
                    <label className="flex items-center gap-1.5 text-xs text-ink-2">
                      Send
                      <Input
                        type="number"
                        min={1}
                        max={90}
                        value={step.delay_days}
                        onChange={(e) => update(i, { delay_days: Number(e.target.value) })}
                        className="h-8 w-16! px-2 text-sm"
                        aria-label={`Days to wait before email ${i + 1}`}
                      />
                      days later if no reply
                    </label>
                  ) : null}
                  {i > 0 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove email ${i + 1}`}
                      onClick={() => {
                        setSteps((all) => all.filter((_, j) => j !== i));
                        setPreviewStep(0);
                      }}
                    >
                      <Icon name="trash" className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Input
                  ref={(el) => {
                    if (el) fieldRefs.current.set(`${i}:subject`, el);
                  }}
                  value={step.subject}
                  onChange={(e) => update(i, { subject: e.target.value })}
                  onFocus={() => (target.current = { step: i, field: 'subject' })}
                  placeholder={i === 0 ? 'Subject' : 'Subject (leave empty to reply in the same thread)'}
                  aria-label={`Subject of email ${i + 1}`}
                  required={i === 0}
                  maxLength={200}
                />
                <Textarea
                  ref={(el) => {
                    if (el) fieldRefs.current.set(`${i}:body`, el);
                  }}
                  value={step.body}
                  onChange={(e) => update(i, { body: e.target.value })}
                  onFocus={() => (target.current = { step: i, field: 'body' })}
                  rows={i === 0 ? 12 : 7}
                  aria-label={`Body of email ${i + 1}`}
                  className="font-mono text-[13px]"
                  required
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-4 lg:col-span-2">
          <div className="rounded-lg border border-hairline p-3 sm:p-4">
            <p className="mb-2 text-sm font-semibold text-ink">Variables</p>
            <p className="mb-3 text-xs text-ink-2">Click to insert into the field you last edited. Add a fallback with a bar: {'{{first_name|there}}'}.</p>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.key}
                  type="button"
                  title={v.description}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertVariable(v.key)}
                  className="rounded-md border border-hairline bg-surface-2 px-2 py-1 font-mono text-[11px] text-ink hover:border-accent"
                >
                  {v.key}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-lg border border-hairline p-3 sm:p-4 lg:sticky lg:top-6">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink">Preview</p>
              <Select value={previewStep} onChange={(e) => setPreviewStep(Number(e.target.value))} className="h-8 w-auto py-0 text-xs" aria-label="Email to preview">
                {steps.map((_, i) => (
                  <option key={i} value={i}>
                    Email {i + 1}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-xs text-ink-2">To: {sampleVars.full_name} &lt;{sampleVars.sample_email}&gt;</p>
            <p className="mt-1 text-sm font-semibold text-ink">{previewSubject || '(no subject)'}</p>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-ink">{previewBody}</pre>
            <p className="mt-3 border-t border-hairline pt-2 text-[11px] text-ink-2">An unsubscribe line and your postal address are added below every email automatically.</p>
          </div>
        </div>
      </div>

      <fieldset className="grid gap-4 border-t border-hairline pt-5 sm:grid-cols-2">
        <legend className="sr-only">Sending rules</legend>
        <div className="flex flex-col gap-3 sm:col-span-2">
          <Checkbox name="auto_send" defaultChecked={d.checked('auto_send', campaign?.auto_send ?? true)} label="Send automatically when a lead qualifies" hint="When off, qualified leads wait for you to queue them." />
          <Checkbox name="allow_role_emails" defaultChecked={d.checked('allow_role_emails', campaign?.allow_role_emails ?? true)} label="Allow general inboxes such as info@ or contact@" hint="Common for small businesses; personal addresses are always preferred." />
          <Checkbox name="allow_guessed_emails" defaultChecked={d.checked('allow_guessed_emails', campaign?.allow_guessed_emails ?? false)} label="Allow guessed addresses" hint="Addresses built from the company's email pattern rather than published. Higher bounce risk." />
          <Checkbox name="active" defaultChecked={d.checked('active', campaign?.active ?? true)} label="Active" hint="When off, nothing from this flow is sent." />
        </div>
        <Field label="Emails per day for this flow" htmlFor="daily_limit" hint="Start low (20–30) on a new mailbox.">
          <Input id="daily_limit" name="daily_limit" type="number" min={1} max={500} defaultValue={d.text('daily_limit', campaign?.daily_limit ?? 30)} />
        </Field>
        <Field label="Minimum fit score to email" htmlFor="min_score">
          <Input id="min_score" name="min_score" type="number" min={0} max={100} defaultValue={d.text('min_score', campaign?.min_score ?? 60)} />
        </Field>
      </fieldset>

      <div className="flex flex-wrap gap-2 border-t border-hairline pt-5">
        <SubmitButton pendingText="Saving…">{campaign ? 'Save changes' : 'Create outreach flow'}</SubmitButton>
      </div>
    </form>
  );
}
