import { all, run, transaction } from '../db';
import { config } from '../env';
import { logActivity } from '../repo/activity';
import {
  findCompanyByDomain,
  findCompanyByName,
  findCompanyBySource,
  insertCompany,
  insertLeadIfMissing,
  mergeCompanies,
  updateCompany,
  upsertContact,
} from '../repo/leads';
import { markProfileRun } from '../repo/profiles';
import type { Candidate, Company, Profile, SearchPlan, Socials } from '../types';
import { addMinutes, errorMessage, hostnameOf, jsonParse, normalizeUrl, nowIso } from '../util';
import { isNonCompanySite } from './domains';
import { formatPhone, normalizeEmail } from './extract';
import { titleMatches } from '../roles';
import { getSettings } from '../repo/settings';
import type { CountryCode } from 'libphonenumber-js';
import { ensurePlan } from './plan';
import { searchOsm } from './sources/osm';
import { searchPlaces } from './sources/places';
import { parseLinkedInResult, parseXResult, webResultToCandidate, webSearch } from './sources/search';

interface RunContext {
  profile: Profile;
  plan: SearchPlan;
  created: number;
  seen: number;
  budget: number;
  bySource: Record<string, number>;
  errors: string[];
}

/** Stores a candidate (deduplicated) and links it to the profile. Returns true when a new lead was created. */
export function ingestCandidate(ctx: Pick<RunContext, 'profile' | 'plan'>, cand: Candidate): boolean {
  const name = cand.name.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!name) return false;
  let website = normalizeUrl(cand.website);
  let domain = hostnameOf(website);
  if (domain && isNonCompanySite(domain)) {
    website = null;
    domain = null;
  }
  const homepage = website ? new URL(website).origin + '/' : null;
  const city = cand.city?.trim() || null;
  const phone = cand.phone ? (formatPhone(cand.phone, (getSettings().default_country || 'US') as CountryCode) ?? cand.phone.trim()) : null;

  return transaction(() => {
    let company: Company | undefined =
      (domain ? findCompanyByDomain(domain) : undefined) ??
      (cand.sourceRef ? findCompanyBySource(cand.source, cand.sourceRef) : undefined) ??
      findCompanyByName(name, city);

    if (!company) {
      const status: Company['status'] = homepage ? 'crawl' : config.searchProvider() ? 'resolve' : 'ready';
      const id = insertCompany({
        name,
        domain,
        website: homepage,
        phone,
        address: cand.address ?? null,
        city,
        country: cand.country ?? null,
        category: cand.category ?? null,
        socials: JSON.stringify(cand.socials ?? {}),
        source: cand.source,
        source_ref: cand.sourceRef ?? null,
        source_url: cand.sourceUrl ?? null,
        search_hint: cand.searchHint ?? null,
        status,
      });
      company = { id, status } as Company;
    } else {
      const patch: Partial<Company> = {};
      if (!company.website && homepage && domain) {
        const owner = findCompanyByDomain(domain);
        if (owner && owner.id !== company.id) {
          mergeCompanies(owner.id, company.id);
          company = owner;
        } else {
          patch.website = homepage;
          patch.domain = domain;
          if (company.status !== 'crawl') patch.status = 'crawl';
        }
      }
      if (!company.phone && phone) patch.phone = phone;
      if (!company.address && cand.address) patch.address = cand.address;
      if (!company.city && city) patch.city = city;
      if (!company.category && cand.category) patch.category = cand.category;
      if (cand.socials && Object.keys(cand.socials).length) {
        patch.socials = JSON.stringify({ ...cand.socials, ...jsonParse<Socials>(company.socials, {}) });
      }
      updateCompany(company.id, patch);
    }

    if (cand.email) {
      const email = normalizeEmail(cand.email);
      if (email) {
        upsertContact({
          company_id: company.id,
          email,
          email_source: 'directory',
          email_evidence: cand.sourceUrl ?? null,
          source: cand.source,
          confidence: 1,
        });
      }
    }
    if (cand.person?.name) {
      upsertContact({
        company_id: company.id,
        name: cand.person.name,
        title: cand.person.title ?? null,
        linkedin_url: cand.person.linkedinUrl ?? null,
        is_decision_maker: titleMatches(cand.person.title, ctx.plan.target_titles) ? 1 : 0,
        source: cand.source,
      });
    }
    return insertLeadIfMissing(ctx.profile.id, company.id).created;
  });
}

// ------------------------------------------------------------ query rotation

interface QueryRow {
  id: number;
  query: string;
  page: number;
  runs: number;
}

/** Picks the least recently used, not yet exhausted queries for a source. Re-opens exhausted queries after a week. */
function pickQueries(profileId: number, source: string, queries: string[], n: number): QueryRow[] {
  for (const q of queries) run('INSERT OR IGNORE INTO search_runs (profile_id, source, query) VALUES (?, ?, ?)', profileId, source, q);
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
  run(
    'UPDATE search_runs SET exhausted = 0, page = 1 WHERE profile_id = ? AND source = ? AND exhausted = 1 AND last_run_at < ?',
    profileId,
    source,
    weekAgo,
  );
  const placeholders = queries.map(() => '?').join(',') || "''";
  return all<QueryRow>(
    `SELECT id, query, page, runs FROM search_runs
     WHERE profile_id = ? AND source = ? AND exhausted = 0 AND query IN (${placeholders})
     ORDER BY last_run_at IS NOT NULL, last_run_at, runs LIMIT ?`,
    profileId,
    source,
    ...queries,
    n,
  );
}

function recordQuery(row: QueryRow, found: number, created: number, maxPages: number) {
  const exhausted = found === 0 || row.page >= maxPages || (created === 0 && row.page >= 3);
  run(
    'UPDATE search_runs SET page = page + 1, runs = runs + 1, last_found = ?, last_run_at = ?, exhausted = ? WHERE id = ?',
    found,
    nowIso(),
    exhausted,
    row.id,
  );
}

function bump(ctx: RunContext, source: string, created: boolean) {
  ctx.seen++;
  if (created) {
    ctx.created++;
    ctx.bySource[source] = (ctx.bySource[source] ?? 0) + 1;
  }
}

// ------------------------------------------------------------ sources

async function discoverOsm(ctx: RunContext) {
  if (!ctx.plan.osm_tags.length || !ctx.profile.locations.length) return;
  const dayAgo = new Date(Date.now() - 86400_000).toISOString();
  for (const location of ctx.profile.locations) {
    if (ctx.created >= ctx.budget) return;
    run('INSERT OR IGNORE INTO search_runs (profile_id, source, query) VALUES (?, ?, ?)', ctx.profile.id, 'osm', location);
    const row = all<{ id: number; last_run_at: string | null }>(
      'SELECT id, last_run_at FROM search_runs WHERE profile_id = ? AND source = ? AND query = ?',
      ctx.profile.id,
      'osm',
      location,
    )[0];
    if (row?.last_run_at && row.last_run_at > dayAgo) continue; // map data changes slowly; once a day is plenty
    const candidates = await searchOsm(location, ctx.plan.osm_tags);
    // Businesses with a website or email first: they are the ones we can research and reach.
    candidates.sort((a, b) => Number(Boolean(b.website || b.email)) - Number(Boolean(a.website || a.email)));
    let created = 0;
    for (const c of candidates) {
      if (ctx.created >= ctx.budget) break;
      const isNew = ingestCandidate(ctx, c);
      bump(ctx, 'osm', isNew);
      if (isNew) created++;
    }
    run('UPDATE search_runs SET runs = runs + 1, last_found = ?, last_run_at = ? WHERE id = ?', candidates.length, nowIso(), row.id);
    logActivity('discovery', `OpenStreetMap: ${candidates.length} listings in ${location}, ${created} new.`, { profileId: ctx.profile.id });
  }
}

async function discoverPlaces(ctx: RunContext) {
  const rows = pickQueries(ctx.profile.id, 'google_places', ctx.plan.places_queries, 3);
  for (const row of rows) {
    if (ctx.created >= ctx.budget) return;
    const candidates = await searchPlaces(row.query);
    let created = 0;
    for (const c of candidates) {
      if (ctx.created >= ctx.budget) break;
      const isNew = ingestCandidate(ctx, c);
      bump(ctx, 'google_places', isNew);
      if (isNew) created++;
    }
    recordQuery(row, candidates.length, created, 1);
    logActivity('discovery', `Google Maps "${row.query}": ${candidates.length} places, ${created} new.`, { profileId: ctx.profile.id });
  }
}

async function discoverWeb(ctx: RunContext, perRun: number) {
  const rows = pickQueries(ctx.profile.id, 'web_search', ctx.plan.web_queries, perRun);
  const hint = ctx.profile.locations[0] ?? '';
  for (const row of rows) {
    if (ctx.created >= ctx.budget) return;
    const results = await webSearch(row.query, row.page);
    let created = 0;
    for (const r of results) {
      if (ctx.created >= ctx.budget) break;
      const cand = webResultToCandidate(r, hint);
      if (!cand) continue;
      const isNew = ingestCandidate(ctx, cand);
      bump(ctx, 'web_search', isNew);
      if (isNew) created++;
    }
    recordQuery(row, results.length, created, 5);
    logActivity('discovery', `Web search "${row.query}" (page ${row.page}): ${results.length} results, ${created} new companies.`, {
      profileId: ctx.profile.id,
    });
  }
}

async function discoverLinkedIn(ctx: RunContext, perRun: number) {
  const rows = pickQueries(ctx.profile.id, 'linkedin', ctx.plan.linkedin_queries, perRun);
  const hint = ctx.profile.locations[0] ?? '';
  for (const row of rows) {
    if (ctx.created >= ctx.budget) return;
    const results = await webSearch(row.query, row.page);
    let created = 0;
    for (const r of results) {
      if (ctx.created >= ctx.budget) break;
      const parsed = parseLinkedInResult(r);
      if (!parsed) continue;
      let cand: Candidate;
      if (parsed.kind === 'person') {
        if (!parsed.company) continue; // without a company we cannot research or reach them
        cand = {
          name: parsed.company,
          source: 'linkedin',
          sourceRef: `company:${parsed.company.toLowerCase()}`,
          sourceUrl: parsed.url,
          searchHint: hint,
          person: { name: parsed.name, title: parsed.title, linkedinUrl: parsed.url },
        };
      } else {
        cand = {
          name: parsed.name,
          source: 'linkedin',
          sourceRef: `company:${parsed.name.toLowerCase()}`,
          sourceUrl: parsed.url,
          searchHint: hint,
          socials: { linkedin: parsed.url },
        };
      }
      const isNew = ingestCandidate(ctx, cand);
      bump(ctx, 'linkedin', isNew);
      if (isNew) created++;
    }
    recordQuery(row, results.length, created, 5);
    logActivity('discovery', `LinkedIn search "${row.query}" (page ${row.page}): ${results.length} results, ${created} new companies.`, {
      profileId: ctx.profile.id,
    });
  }
}

async function discoverX(ctx: RunContext, perRun: number) {
  const rows = pickQueries(ctx.profile.id, 'x', ctx.plan.x_queries, perRun);
  const hint = ctx.profile.locations[0] ?? '';
  for (const row of rows) {
    if (ctx.created >= ctx.budget) return;
    const results = await webSearch(row.query, row.page);
    let created = 0;
    for (const r of results) {
      if (ctx.created >= ctx.budget) break;
      const p = parseXResult(r);
      if (!p) continue;
      const isNew = ingestCandidate(ctx, {
        name: p.name,
        website: p.website,
        source: 'x',
        sourceRef: `handle:${p.handle.toLowerCase()}`,
        sourceUrl: p.url,
        searchHint: hint,
        socials: { x: p.url },
      });
      bump(ctx, 'x', isNew);
      if (isNew) created++;
    }
    recordQuery(row, results.length, created, 3);
  }
}

export interface DiscoveryResult {
  created: number;
  seen: number;
  bySource: Record<string, number>;
  errors: string[];
}

export async function runDiscovery(profile: Profile): Promise<DiscoveryResult> {
  const plan = await ensurePlan(profile);
  const ctx: RunContext = {
    profile,
    plan,
    created: 0,
    seen: 0,
    budget: Math.max(1, profile.max_new_leads_per_run),
    bySource: {},
    errors: [],
  };
  const perRun = Math.max(1, config.searchQueriesPerRun());
  const hasSearch = Boolean(config.searchProvider());
  const steps: [string, () => Promise<void>][] = [];
  if (profile.sources.osm) steps.push(['OpenStreetMap', () => discoverOsm(ctx)]);
  if (profile.sources.google_places && config.googlePlacesApiKey()) steps.push(['Google Maps', () => discoverPlaces(ctx)]);
  if (profile.sources.web_search && hasSearch) steps.push(['Web search', () => discoverWeb(ctx, perRun)]);
  if (profile.sources.linkedin && hasSearch) steps.push(['LinkedIn search', () => discoverLinkedIn(ctx, Math.ceil(perRun / 2))]);
  if (profile.sources.x && hasSearch) steps.push(['X search', () => discoverX(ctx, Math.ceil(perRun / 4))]);

  for (const [label, step] of steps) {
    if (ctx.created >= ctx.budget) break;
    try {
      await step();
    } catch (err) {
      const msg = `${label} failed: ${errorMessage(err)}`;
      ctx.errors.push(msg);
      logActivity('discovery', msg, { level: 'warn', profileId: profile.id });
    }
  }
  return ctx;
}

/** Runs discovery for the next profile that is due. */
export async function runDueDiscovery(dueProfiles: Profile[]): Promise<void> {
  const profile = dueProfiles[0];
  if (!profile) return;
  const next = addMinutes(new Date(), Math.max(15, profile.run_interval_minutes)).toISOString();
  markProfileRun(profile.id, 'Running…', next);
  logActivity('discovery', `Searching for new prospects for "${profile.name}".`, { profileId: profile.id });
  const result = await runDiscovery(profile);
  const parts = Object.entries(result.bySource).map(([k, v]) => `${k}: ${v}`);
  const summary =
    `${result.created} new lead${result.created === 1 ? '' : 's'}` +
    (parts.length ? ` (${parts.join(', ')})` : '') +
    (result.errors.length ? `; ${result.errors.length} source error(s)` : '');
  markProfileRun(profile.id, summary, next);
  const noSources =
    !profile.sources.osm &&
    !(profile.sources.google_places && config.googlePlacesApiKey()) &&
    !((profile.sources.web_search || profile.sources.linkedin || profile.sources.x) && config.searchProvider());
  logActivity(
    'discovery',
    noSources
      ? `"${profile.name}": no usable sources. Enable OpenStreetMap, or configure web search / Google Places.`
      : `"${profile.name}": ${summary}.`,
    { profileId: profile.id, level: noSources ? 'warn' : result.created ? 'success' : 'info' },
  );
}
