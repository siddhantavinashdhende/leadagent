import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, EmptyState, LinkButton, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { listCampaigns } from '@/lib/repo/campaigns';
import { listProfiles, profileCounts } from '@/lib/repo/profiles';
import { timeAgo } from '@/lib/util';
import { runProfileNow, toggleProfile } from './actions';

export const metadata: Metadata = { title: 'Ideal clients' };

export default async function ProfilesPage() {
  await requireAuth();
  const profiles = listProfiles();
  const counts = profileCounts();
  const campaigns = new Map(listCampaigns().map((c) => [c.id, c.name]));
  return (
    <>
      <PageHeader
        title="Ideal clients"
        description="Each profile tells the agent who to look for, where, and which outreach flow to use."
        actions={
          <LinkButton href="/profiles/new" variant="primary">
            <Icon name="plus" /> New ideal client
          </LinkButton>
        }
      />
      {profiles.length === 0 ? (
        <EmptyState
          title="No ideal clients yet"
          action={
            <LinkButton href="/profiles/new" variant="primary">
              <Icon name="plus" /> Describe your first ideal client
            </LinkButton>
          }
        >
          Describe the businesses you want to reach. The agent will search maps, the web and public profiles for matches.
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {profiles.map((p) => {
            const c = counts.get(p.id);
            return (
              <article key={p.id} className="flex flex-col rounded-xl border border-hairline bg-surface p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/profiles/${p.id}`} className="min-w-0 hover:underline">
                    <h2 className="truncate text-base font-semibold text-ink">{p.name}</h2>
                  </Link>
                  <Badge tone={p.active ? 'good' : 'neutral'}>{p.active ? 'Active' : 'Paused'}</Badge>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-ink-2">
                  {[p.categories.slice(0, 3).join(', '), p.locations.slice(0, 3).join(', ')].filter(Boolean).join(' · ') || p.description}
                </p>
                <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
                  {[
                    ['Leads', c?.total ?? 0],
                    ['Qualified', c?.qualified ?? 0],
                    ['Contacted', c?.contacted ?? 0],
                    ['Replied', c?.replied ?? 0],
                  ].map(([label, n]) => (
                    <div key={label} className="rounded-lg bg-surface-2 px-1 py-2">
                      <dd className="text-base font-semibold text-ink">{n}</dd>
                      <dt className="text-[11px] text-ink-2">{label}</dt>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-ink-2">
                  Outreach: {p.campaign_id ? campaigns.get(p.campaign_id) ?? '—' : 'none (collect only)'}
                  <br />
                  Last search {timeAgo(p.last_run_at)}
                  {p.last_run_summary ? ` — ${p.last_run_summary}` : ''}
                </p>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-hairline pt-3">
                  <LinkButton href={`/profiles/${p.id}`} size="sm">
                    Edit
                  </LinkButton>
                  <form action={runProfileNow}>
                    <input type="hidden" name="id" value={p.id} />
                    <SubmitButton size="sm" variant="secondary" pendingText="Queued…">
                      <Icon name="refresh" className="h-3.5 w-3.5" /> Search now
                    </SubmitButton>
                  </form>
                  <form action={toggleProfile}>
                    <input type="hidden" name="id" value={p.id} />
                    <SubmitButton size="sm" variant="ghost" pendingText="Saving…">
                      {p.active ? 'Pause' : 'Activate'}
                    </SubmitButton>
                  </form>
                  <LinkButton href={`/leads?profile=${p.id}`} size="sm" variant="ghost">
                    View leads
                  </LinkButton>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
