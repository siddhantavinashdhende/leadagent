import { all, get, run } from '../db';
import { DEFAULT_TARGET_ROLES, ROLE_KEYS } from '../roles';
import type { Profile, ProfileInput, ProfileSources, SearchPlan } from '../types';
import { jsonParse, nowIso } from '../util';

interface ProfileRow {
  id: number;
  name: string;
  description: string;
  categories: string;
  locations: string;
  keywords: string;
  exclude_keywords: string;
  job_titles: string;
  company_size: string;
  sources: string;
  min_score: number;
  run_interval_minutes: number;
  max_new_leads_per_run: number;
  campaign_id: number | null;
  active: number;
  target_roles: string;
  plan: string | null;
  plan_source: 'ai' | 'rules' | null;
  next_run_at: string | null;
  last_run_at: string | null;
  last_run_summary: string | null;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_SOURCES: ProfileSources = {
  osm: true,
  google_places: true,
  web_search: true,
  linkedin: true,
  x: false,
};

function toProfile(r: ProfileRow): Profile {
  return {
    ...r,
    categories: jsonParse<string[]>(r.categories, []),
    locations: jsonParse<string[]>(r.locations, []),
    keywords: jsonParse<string[]>(r.keywords, []),
    exclude_keywords: jsonParse<string[]>(r.exclude_keywords, []),
    job_titles: jsonParse<string[]>(r.job_titles, []),
    sources: { ...DEFAULT_SOURCES, ...jsonParse<Partial<ProfileSources>>(r.sources, {}) },
    active: r.active === 1,
    target_roles: jsonParse<string[]>(r.target_roles, [...DEFAULT_TARGET_ROLES]).filter((k) => (ROLE_KEYS as readonly string[]).includes(k)),
    plan: jsonParse<SearchPlan | null>(r.plan, null),
  };
}

export function listProfiles(): Profile[] {
  return all<ProfileRow>('SELECT * FROM profiles ORDER BY active DESC, name COLLATE NOCASE').map(toProfile);
}

export function getProfile(id: number): Profile | undefined {
  const row = get<ProfileRow>('SELECT * FROM profiles WHERE id = ?', id);
  return row ? toProfile(row) : undefined;
}

export function createProfile(input: ProfileInput): number {
  const r = run(
    `INSERT INTO profiles (name, description, categories, locations, keywords, exclude_keywords, job_titles,
       company_size, sources, min_score, run_interval_minutes, max_new_leads_per_run, campaign_id, active, target_roles)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.name,
    input.description,
    JSON.stringify(input.categories),
    JSON.stringify(input.locations),
    JSON.stringify(input.keywords),
    JSON.stringify(input.exclude_keywords),
    JSON.stringify(input.job_titles),
    input.company_size,
    JSON.stringify(input.sources),
    input.min_score,
    input.run_interval_minutes,
    input.max_new_leads_per_run,
    input.campaign_id,
    input.active,
    JSON.stringify(input.target_roles ?? DEFAULT_TARGET_ROLES),
  );
  return r.lastInsertRowid;
}

/** Updates a profile. Targeting changes clear the cached search plan so it is rebuilt. */
export function updateProfile(id: number, input: ProfileInput): void {
  const before = getProfile(id);
  if (!before) return;
  const targetingChanged =
    before.description !== input.description ||
    JSON.stringify([before.categories, before.locations, before.keywords, before.exclude_keywords, before.job_titles, before.company_size, before.target_roles]) !==
      JSON.stringify([input.categories, input.locations, input.keywords, input.exclude_keywords, input.job_titles, input.company_size, input.target_roles]);
  run(
    `UPDATE profiles SET name = ?, description = ?, categories = ?, locations = ?, keywords = ?, exclude_keywords = ?,
       job_titles = ?, company_size = ?, sources = ?, min_score = ?, run_interval_minutes = ?, max_new_leads_per_run = ?,
       campaign_id = ?, active = ?, target_roles = ?, updated_at = ?
       ${targetingChanged ? ', plan = NULL, plan_source = NULL, next_run_at = NULL' : ''}
     WHERE id = ?`,
    input.name,
    input.description,
    JSON.stringify(input.categories),
    JSON.stringify(input.locations),
    JSON.stringify(input.keywords),
    JSON.stringify(input.exclude_keywords),
    JSON.stringify(input.job_titles),
    input.company_size,
    JSON.stringify(input.sources),
    input.min_score,
    input.run_interval_minutes,
    input.max_new_leads_per_run,
    input.campaign_id,
    input.active,
    JSON.stringify(input.target_roles ?? DEFAULT_TARGET_ROLES),
    nowIso(),
    id,
  );
  if (targetingChanged) run('DELETE FROM search_runs WHERE profile_id = ?', id);
}

export function deleteProfile(id: number): void {
  run('DELETE FROM profiles WHERE id = ?', id);
}

export function setProfileActive(id: number, active: boolean): void {
  run('UPDATE profiles SET active = ?, updated_at = ? WHERE id = ?', active, nowIso(), id);
}

export function setProfilePlan(id: number, plan: SearchPlan, source: 'ai' | 'rules'): void {
  run('UPDATE profiles SET plan = ?, plan_source = ?, updated_at = ? WHERE id = ?', JSON.stringify(plan), source, nowIso(), id);
}

export function clearProfilePlan(id: number): void {
  run('UPDATE profiles SET plan = NULL, plan_source = NULL, next_run_at = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
}

export function requestRunNow(id: number): void {
  run('UPDATE profiles SET next_run_at = NULL, updated_at = ? WHERE id = ?', nowIso(), id);
}

export function dueProfiles(now = nowIso()): Profile[] {
  return all<ProfileRow>(
    'SELECT * FROM profiles WHERE active = 1 AND (next_run_at IS NULL OR next_run_at <= ?) ORDER BY next_run_at IS NOT NULL, next_run_at',
    now,
  ).map(toProfile);
}

export function markProfileRun(id: number, summary: string, nextRunAt: string): void {
  run(
    'UPDATE profiles SET last_run_at = ?, last_run_summary = ?, next_run_at = ? WHERE id = ?',
    nowIso(),
    summary,
    nextRunAt,
    id,
  );
}

export interface ProfileCounts {
  profile_id: number;
  total: number;
  qualified: number;
  contacted: number;
  replied: number;
}

export function profileCounts(): Map<number, ProfileCounts> {
  const rows = all<ProfileCounts>(
    `SELECT profile_id,
            COUNT(*) AS total,
            SUM(status IN ('qualified','contacted','replied')) AS qualified,
            SUM(status IN ('contacted','replied')) AS contacted,
            SUM(status = 'replied') AS replied
     FROM leads GROUP BY profile_id`,
  );
  return new Map(rows.map((r) => [r.profile_id, r]));
}

export interface SearchRunRow {
  id: number;
  profile_id: number;
  source: string;
  query: string;
  page: number;
  exhausted: number;
  runs: number;
  last_found: number;
  last_run_at: string | null;
}

export function searchRunsForProfile(profileId: number): SearchRunRow[] {
  return all<SearchRunRow>('SELECT * FROM search_runs WHERE profile_id = ? ORDER BY last_run_at DESC', profileId);
}

/** Ideal-client profiles that have a lead for this company. */
export function profilesForCompany(companyId: number): Profile[] {
  return all<ProfileRow>(
    'SELECT p.* FROM profiles p WHERE p.id IN (SELECT profile_id FROM leads WHERE company_id = ?)',
    companyId,
  ).map(toProfile);
}
