'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { Checkbox, Field, Input, Notice, Select, Textarea } from '@/components/ui';
import { formDefaults } from '@/lib/form';
import { DEFAULT_TARGET_ROLES, ROLE_OPTIONS } from '@/lib/roles';
import { SOURCE_LABELS, type Profile, type SourceKey } from '@/lib/types';
import { saveProfile, type FormState } from './actions';

export interface SourceAvailability {
  key: SourceKey;
  available: boolean;
  note: string;
}

const INTERVALS = [
  { value: 60, label: 'Every hour' },
  { value: 180, label: 'Every 3 hours' },
  { value: 360, label: 'Every 6 hours' },
  { value: 720, label: 'Every 12 hours' },
  { value: 1440, label: 'Once a day' },
  { value: 10080, label: 'Once a week' },
];

const SIZES = ['', '1-10', '11-50', '51-200', '201-1000', '1000+'];

export function ProfileForm({
  profile,
  campaigns,
  sources,
}: {
  profile?: Profile;
  campaigns: { id: number; name: string }[];
  sources: SourceAvailability[];
}) {
  const [state, action] = useActionState<FormState, FormData>(saveProfile, {});
  const list = (items?: string[]) => (items ?? []).join('\n');
  const d = formDefaults(state.values);
  return (
    <form action={action} className="flex flex-col gap-6">
      {profile ? <input type="hidden" name="id" value={profile.id} /> : null}
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}

      <div className="grid gap-4">
        <Field label="Name" htmlFor="name" hint="Only you see this, e.g. “Dental clinics in Pune”.">
          <Input id="name" name="name" defaultValue={d.text('name', profile?.name)} required maxLength={120} />
        </Field>
        <Field
          label="Describe your ideal client"
          htmlFor="description"
          hint="Who they are, what they sell, signs they need you, and anything that rules them out. Written like you would brief a sales assistant."
        >
          <Textarea
            id="description"
            name="description"
            rows={5}
            defaultValue={d.text('description', profile?.description)}
            placeholder="Independent dental clinics with 1–3 locations that offer implants or aligners, have a website but weak online booking, and are run by the owner-dentist."
          />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Business categories" htmlFor="categories" hint="One per line or comma-separated.">
          <Textarea id="categories" name="categories" rows={3} defaultValue={d.text('categories', list(profile?.categories))} placeholder={'dental clinic\northodontist'} />
        </Field>
        <Field label="Locations" htmlFor="locations" hint="City, region or country. One per line.">
          <Textarea id="locations" name="locations" rows={3} defaultValue={d.text('locations', list(profile?.locations))} placeholder={'Pune, India\nMumbai, India'} />
        </Field>
        <Field label="Good-fit keywords" htmlFor="keywords" hint="Words on their website that signal a fit.">
          <Textarea id="keywords" name="keywords" rows={3} defaultValue={d.text('keywords', list(profile?.keywords))} placeholder={'implants\naligners\ncosmetic dentistry'} />
        </Field>
        <Field label="Exclude if they mention" htmlFor="exclude_keywords" hint="Leads with these words are rejected.">
          <Textarea id="exclude_keywords" name="exclude_keywords" rows={3} defaultValue={d.text('exclude_keywords', list(profile?.exclude_keywords))} placeholder={'hospital\nfranchise\ngovernment'} />
        </Field>
        <Field label="Other job titles to find" htmlFor="job_titles" hint="Any titles not in the list below, e.g. Practice Manager or Head of Procurement.">
          <Textarea id="job_titles" name="job_titles" rows={3} defaultValue={d.text('job_titles', list(profile?.job_titles))} placeholder={'Practice Manager\nHead of Procurement'} />
        </Field>
        <Field label="Company size" htmlFor="company_size">
          <Select id="company_size" name="company_size" defaultValue={d.text('company_size', profile?.company_size ?? '')}>
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {s ? `${s} employees` : 'Any size'}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <fieldset>
        <legend className="mb-1 text-sm font-medium text-ink">People to find</legend>
        <p className="mb-3 text-xs text-ink-2">
          For each company that fits, the agent looks for these people and collects their email, phone and public profiles. The most senior one with a usable email gets your outreach.
        </p>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {ROLE_OPTIONS.map((r) => (
            <Checkbox
              key={r.key}
              name={`role_${r.key}`}
              defaultChecked={d.checked(`role_${r.key}`, profile ? profile.target_roles.includes(r.key) : DEFAULT_TARGET_ROLES.includes(r.key))}
              label={r.label}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-medium text-ink">Where to look</legend>
        {sources.map((s) => (
          <Checkbox
            key={s.key}
            name={`source_${s.key}`}
            defaultChecked={d.checked(`source_${s.key}`, profile ? profile.sources[s.key] : s.available && s.key !== 'x')}
            label={SOURCE_LABELS[s.key]}
            hint={s.note}
          />
        ))}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Minimum fit score" htmlFor="min_score" hint="0–100. Leads below this are marked “not a fit”.">
          <Input id="min_score" name="min_score" type="number" min={0} max={100} defaultValue={d.text('min_score', profile?.min_score ?? 60)} />
        </Field>
        <Field label="Search for new prospects" htmlFor="run_interval_minutes">
          <Select id="run_interval_minutes" name="run_interval_minutes" defaultValue={d.text('run_interval_minutes', profile?.run_interval_minutes ?? 360)}>
            {INTERVALS.map((i) => (
              <option key={i.value} value={i.value}>
                {i.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="New leads per search" htmlFor="max_new_leads_per_run" hint="Caps how many new companies each run adds.">
          <Input id="max_new_leads_per_run" name="max_new_leads_per_run" type="number" min={1} max={500} defaultValue={d.text('max_new_leads_per_run', profile?.max_new_leads_per_run ?? 40)} />
        </Field>
      </div>

      <Field
        label="Outreach flow"
        htmlFor="campaign_id"
        hint="Qualified leads are emailed with this flow's template, deck and calendar link. Leave empty to only collect leads."
      >
        <Select id="campaign_id" name="campaign_id" defaultValue={d.text('campaign_id', profile?.campaign_id ?? '')}>
          <option value="">No outreach — collect leads only</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </Field>

      <Checkbox name="active" defaultChecked={d.checked('active', profile ? profile.active : true)} label="Active" hint="When off, the agent stops searching and scoring for this ideal client." />

      <div className="flex flex-wrap gap-2 border-t border-hairline pt-5">
        <SubmitButton pendingText="Saving…">{profile ? 'Save changes' : 'Create and start searching'}</SubmitButton>
      </div>
    </form>
  );
}
