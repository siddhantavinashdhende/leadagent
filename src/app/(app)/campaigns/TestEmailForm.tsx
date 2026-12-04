'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { Field, Input, Notice, Select } from '@/components/ui';
import { formDefaults } from '@/lib/form';
import { sendTestEmail, type FormState } from './actions';

export function TestEmailForm({ campaignId, steps, defaultTo }: { campaignId: number; steps: number; defaultTo: string }) {
  const [state, action] = useActionState<FormState, FormData>(sendTestEmail, {});
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={campaignId} />
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      {state.ok ? <Notice tone="good">{state.ok}</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <Field label="Send to" htmlFor="test_to">
          <Input id="test_to" name="to" type="email" defaultValue={d.text('to', defaultTo)} placeholder="you@company.com" />
        </Field>
        <Field label="Email" htmlFor="test_step">
          <Select id="test_step" name="step" defaultValue={d.text('step', 1)}>
            {Array.from({ length: steps }, (_, i) => (
              <option key={i} value={i + 1}>
                Email {i + 1}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div>
        <SubmitButton variant="secondary" pendingText="Sending…">
          Send test
        </SubmitButton>
      </div>
    </form>
  );
}
