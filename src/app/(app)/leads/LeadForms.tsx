'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { Checkbox, Field, Input, Notice, Select } from '@/components/ui';
import { formDefaults } from '@/lib/form';
import { addContact, startSequence, type FormState } from './actions';

export function StartSequenceForm({ leadId, campaigns, defaultCampaign }: { leadId: number; campaigns: { id: number; name: string }[]; defaultCampaign: number | null }) {
  const [state, action] = useActionState<FormState, FormData>(startSequence, {});
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="lead_id" value={leadId} />
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Select name="campaign_id" defaultValue={d.text('campaign_id', defaultCampaign ?? '')} aria-label="Outreach flow" className="sm:max-w-xs">
          <option value="">Choose an outreach flow…</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <SubmitButton pendingText="Queuing…">Start sequence</SubmitButton>
      </div>
      <p className="text-xs text-ink-2">The first email goes out at the next slot inside your sending hours.</p>
    </form>
  );
}

export function AddContactForm({ leadId }: { leadId: number }) {
  const [state, action] = useActionState<FormState, FormData>(addContact, {});
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="lead_id" value={leadId} />
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name" htmlFor="c_name">
          <Input id="c_name" name="name" defaultValue={d.text('name', '')} />
        </Field>
        <Field label="Title" htmlFor="c_title">
          <Input id="c_title" name="title" defaultValue={d.text('title', '')} />
        </Field>
        <Field label="Email" htmlFor="c_email">
          <Input id="c_email" name="email" type="email" defaultValue={d.text('email', '')} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-4">
        <Checkbox name="decision_maker" defaultChecked={d.checked('decision_maker', false)} label="Decision maker" />
        <Checkbox name="make_primary" defaultChecked={d.checked('make_primary', true)} label="Email this person" />
      </div>
      <div>
        <SubmitButton variant="secondary" pendingText="Adding…">
          Add contact
        </SubmitButton>
      </div>
    </form>
  );
}
