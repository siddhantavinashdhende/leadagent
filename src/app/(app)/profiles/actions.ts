'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAuth } from '@/lib/auth';
import { all, run, transaction } from '@/lib/db';
import { logActivity } from '@/lib/repo/activity';
import { getCampaign } from '@/lib/repo/campaigns';
import {
  DEFAULT_SOURCES,
  clearProfilePlan,
  createProfile,
  deleteProfile,
  getProfile,
  requestRunNow,
  setProfileActive,
  updateProfile,
} from '@/lib/repo/profiles';
import { formValues, type FormValues } from '@/lib/form';
import type { ProfileInput, ProfileSources, SourceKey } from '@/lib/types';
import { ROLE_KEYS, titlesToRoles } from '@/lib/roles';
import { clamp, parseList } from '@/lib/util';

export interface FormState {
  error?: string;
  values?: FormValues;
}

function int(value: FormDataEntryValue | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(value ?? ''), 10);
  return clamp(Number.isFinite(n) ? n : fallback, min, max);
}

function parseProfile(formData: FormData): { value: ProfileInput } | { error: string } {
  const name = String(formData.get('name') ?? '').trim().slice(0, 120);
  const description = String(formData.get('description') ?? '').trim().slice(0, 4000);
  const categories = parseList(formData.get('categories'));
  const locations = parseList(formData.get('locations'), 30);
  if (!name) return { error: 'Give this ideal client a name.' };
  if (!description && !categories.length) return { error: 'Describe your ideal client or list at least one business category.' };
  const sources = { ...DEFAULT_SOURCES };
  for (const key of Object.keys(DEFAULT_SOURCES) as SourceKey[]) sources[key] = formData.get(`source_${key}`) === 'on';
  if (!Object.values(sources).some(Boolean)) return { error: 'Turn on at least one source.' };
  if (sources.osm && !locations.length && !sources.web_search && !sources.google_places && !sources.linkedin) {
    return { error: 'OpenStreetMap needs at least one location.' };
  }
  // Titles that name a role ("Founders", "CFO", "CXO") become role choices; the rest stay as titles.
  const titles = titlesToRoles(parseList(formData.get('job_titles'), 20));
  const checkedRoles = ROLE_KEYS.filter((k) => formData.get(`role_${k}`) === 'on');
  const campaignRaw = Number(formData.get('campaign_id'));
  const campaignId = campaignRaw && getCampaign(campaignRaw) ? campaignRaw : null;
  return {
    value: {
      name,
      description,
      categories,
      locations,
      keywords: parseList(formData.get('keywords')),
      exclude_keywords: parseList(formData.get('exclude_keywords')),
      job_titles: titles.rest,
      company_size: String(formData.get('company_size') ?? '').slice(0, 40),
      sources: sources as ProfileSources,
      min_score: int(formData.get('min_score'), 60, 0, 100),
      run_interval_minutes: int(formData.get('run_interval_minutes'), 360, 30, 10080),
      max_new_leads_per_run: int(formData.get('max_new_leads_per_run'), 40, 1, 500),
      campaign_id: campaignId,
      active: formData.get('active') === 'on',
      target_roles: ROLE_KEYS.filter((k) => checkedRoles.includes(k) || titles.roles.includes(k)),
    },
  };
}

export async function saveProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAuth();
  const parsed = parseProfile(formData);
  if ('error' in parsed) return { error: parsed.error, values: formValues(formData) };
  const idRaw = Number(formData.get('id'));
  let id: number;
  if (idRaw && getProfile(idRaw)) {
    id = idRaw;
    updateProfile(id, parsed.value);
    logActivity('system', `Updated ideal client "${parsed.value.name}".`, { profileId: id });
  } else {
    id = createProfile(parsed.value);
    logActivity('system', `Created ideal client "${parsed.value.name}". The agent will start searching shortly.`, { profileId: id });
  }
  revalidatePath('/', 'layout');
  redirect(`/profiles/${id}?saved=1`);
}

function idFrom(formData: FormData): number {
  return Number(formData.get('id')) || 0;
}

export async function runProfileNow(formData: FormData): Promise<void> {
  await requireAuth();
  const id = idFrom(formData);
  const profile = getProfile(id);
  if (!profile) return;
  if (!profile.active) setProfileActive(id, true);
  requestRunNow(id);
  logActivity('discovery', `Manual search requested for "${profile.name}".`, { profileId: id });
  revalidatePath('/', 'layout');
}

export async function toggleProfile(formData: FormData): Promise<void> {
  await requireAuth();
  const id = idFrom(formData);
  const profile = getProfile(id);
  if (!profile) return;
  setProfileActive(id, !profile.active);
  revalidatePath('/', 'layout');
}

export async function rebuildPlan(formData: FormData): Promise<void> {
  await requireAuth();
  const id = idFrom(formData);
  if (!getProfile(id)) return;
  clearProfilePlan(id);
  revalidatePath('/', 'layout');
}

export async function removeProfile(formData: FormData): Promise<void> {
  await requireAuth();
  const id = idFrom(formData);
  const profile = getProfile(id);
  if (profile) {
    deleteProfile(id);
    logActivity('system', `Deleted ideal client "${profile.name}" and its leads.`);
  }
  revalidatePath('/', 'layout');
  redirect('/profiles');
}

/** Re-reads the websites of this profile's qualified leads and searches for their people again. */
export async function researchQualifiedLeads(formData: FormData): Promise<void> {
  await requireAuth();
  const id = idFrom(formData);
  const profile = getProfile(id);
  if (!profile) return;
  const rows = all<{ lead_id: number; company_id: number }>(
    "SELECT id AS lead_id, company_id FROM leads WHERE profile_id = ? AND status = 'qualified' AND next_step IS NULL AND last_contacted_at IS NULL",
    id,
  );
  transaction(() => {
    for (const r of rows) {
      run(
        `UPDATE companies SET people_status = NULL, attempts = 0, next_attempt_at = NULL, error = NULL,
           status = CASE WHEN website IS NOT NULL THEN 'crawl' ELSE status END WHERE id = ?`,
        r.company_id,
      );
      run("UPDATE leads SET status = 'pending', analyzed_at = NULL WHERE id = ?", r.lead_id);
    }
  });
  logActivity('discovery', `Re-researching ${rows.length} qualified lead(s) of "${profile.name}" to find their people.`, { profileId: id });
  revalidatePath('/', 'layout');
}
