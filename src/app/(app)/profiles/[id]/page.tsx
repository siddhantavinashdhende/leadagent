import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Card, LinkButton, Notice, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { listCampaigns } from '@/lib/repo/campaigns';
import { getProfile, profileCounts, searchRunsForProfile } from '@/lib/repo/profiles';
import { getSettings } from '@/lib/repo/settings';
import { roleLabel } from '@/lib/roles';
import { formatDateTime, timeAgo } from '@/lib/util';
import { rebuildPlan, removeProfile, researchQualifiedLeads, runProfileNow, toggleProfile } from '../actions';
import { ProfileForm } from '../ProfileForm';
import { sourceAvailability } from '../sources';

export const metadata: Metadata = { title: 'Ideal client' };

const SOURCE_NAMES: Record<string, string> = {
  osm: 'OpenStreetMap',
  google_places: 'Google Maps',
  web_search: 'Web',
  linkedin: 'LinkedIn',
  x: 'X',
};

function QueryList({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-ink-2">{title}</p>
      <ul className="flex flex-col gap-1">
        {items.map((q) => (
          <li key={q} className="break-words rounded-md bg-surface-2 px-2 py-1 font-mono text-xs text-ink">
            {q}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function ProfilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  await requireAuth();
  const { id } = await params;
  const { saved } = await searchParams;
  const profile = getProfile(Number(id));
  if (!profile) notFound();
  const counts = profileCounts().get(profile.id);
  const runs = searchRunsForProfile(profile.id);
  const campaigns = listCampaigns().map((c) => ({ id: c.id, name: c.name }));
  const tz = getSettings().timezone;
  const plan = profile.plan;

  return (
    <>
      <PageHeader
        title={profile.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={profile.active ? 'good' : 'neutral'}>{profile.active ? 'Active' : 'Paused'}</Badge>
            <span>
              {counts?.total ?? 0} leads · {counts?.qualified ?? 0} qualified · {counts?.contacted ?? 0} contacted · {counts?.replied ?? 0} replied
            </span>
          </span>
        }
        actions={
          <>
            <form action={runProfileNow}>
              <input type="hidden" name="id" value={profile.id} />
              <SubmitButton variant="primary" pendingText="Queued…">
                <Icon name="refresh" /> Search now
              </SubmitButton>
            </form>
            <form action={toggleProfile}>
              <input type="hidden" name="id" value={profile.id} />
              <SubmitButton variant="secondary" pendingText="Saving…">
                {profile.active ? 'Pause' : 'Activate'}
              </SubmitButton>
            </form>
            <LinkButton href={`/leads?profile=${profile.id}`}>View leads</LinkButton>
          </>
        }
      />
      {saved ? (
        <div className="mb-4">
          <Notice tone="good">Saved. The agent picks up changes within a few seconds.</Notice>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:order-2">
          <Card title="Schedule">
            <dl className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-ink-2">Last search</dt>
                <dd className="text-right text-ink">{timeAgo(profile.last_run_at)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-ink-2">Next search</dt>
                <dd className="text-right text-ink">{profile.active ? (profile.next_run_at ? formatDateTime(profile.next_run_at, tz) : 'Now') : 'Paused'}</dd>
              </div>
              {profile.last_run_summary ? <p className="rounded-md bg-surface-2 px-2.5 py-2 text-xs text-ink-2">{profile.last_run_summary}</p> : null}
            </dl>
            {(counts?.qualified ?? 0) > 0 ? (
              <form action={researchQualifiedLeads} className="mt-4 border-t border-hairline pt-3">
                <input type="hidden" name="id" value={profile.id} />
                <SubmitButton size="sm" variant="secondary" pendingText="Queued…" className="w-full">
                  <Icon name="users" className="h-3.5 w-3.5" /> Find people for qualified leads
                </SubmitButton>
                <p className="mt-1.5 text-xs text-ink-2">Re-reads their websites and looks for the people you chose, without emailing anyone already contacted.</p>
              </form>
            ) : null}
          </Card>

          <Card
            title="Search plan"
            description={plan ? `Built with ${profile.plan_source === 'ai' ? 'AI' : 'rules'} from your description` : 'Built on the next search'}
            actions={
              plan ? (
                <form action={rebuildPlan}>
                  <input type="hidden" name="id" value={profile.id} />
                  <SubmitButton size="sm" variant="ghost" pendingText="…">
                    Rebuild
                  </SubmitButton>
                </form>
              ) : null
            }
          >
            {plan ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-ink">{plan.summary}</p>
                <QueryList title="Map searches" items={plan.places_queries.slice(0, 6)} />
                <QueryList title="OpenStreetMap tags" items={plan.osm_tags.map((t) => `${t.key}=${t.value}`)} />
                <QueryList title="Web searches" items={plan.web_queries.slice(0, 8)} />
                <QueryList title="LinkedIn searches" items={plan.linkedin_queries.slice(0, 5)} />
                <p className="text-xs text-ink-2">
                  People to find: {[...profile.target_roles.map((r) => roleLabel(r) ?? r), ...profile.job_titles].join(', ') || 'not set'}
                </p>
              </div>
            ) : (
              <p className="text-sm text-ink-2">The agent turns your description into searches for maps, the web and LinkedIn when it next runs.</p>
            )}
          </Card>

          {runs.length ? (
            <Card title="Search history">
              <ul className="-my-1 flex max-h-80 flex-col divide-y divide-hairline overflow-auto">
                {runs.slice(0, 40).map((r) => (
                  <li key={r.id} className="py-2 text-xs">
                    <p className="break-words text-ink">
                      <span className="font-medium">{SOURCE_NAMES[r.source] ?? r.source}:</span> {r.query}
                    </p>
                    <p className="text-ink-2">
                      {r.runs} run{r.runs === 1 ? '' : 's'} · last found {r.last_found} · {timeAgo(r.last_run_at)}
                      {r.exhausted ? ' · resting for a week' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="flex flex-col gap-4 lg:order-1 lg:col-span-2">
          <Card title="Targeting">
            <ProfileForm profile={profile} campaigns={campaigns} sources={sourceAvailability()} />
          </Card>
          <Card title="Delete ideal client">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-2">Removes this profile and all of its leads. Sent-email history for those leads is deleted too.</p>
              <form action={removeProfile}>
                <input type="hidden" name="id" value={profile.id} />
                <SubmitButton variant="danger" pendingText="Deleting…" confirm={`Delete “${profile.name}” and all of its leads?`}>
                  <Icon name="trash" /> Delete
                </SubmitButton>
              </form>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
