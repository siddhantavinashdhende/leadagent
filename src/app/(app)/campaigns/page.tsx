import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { Badge, EmptyState, LinkButton, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { campaignCounts, getSteps, listCampaigns } from '@/lib/repo/campaigns';
import { listProfiles } from '@/lib/repo/profiles';

export const metadata: Metadata = { title: 'Outreach' };

export default async function CampaignsPage() {
  await requireAuth();
  const campaigns = listCampaigns();
  const counts = campaignCounts();
  const profiles = listProfiles();
  return (
    <>
      <PageHeader
        title="Outreach flows"
        description="Each flow is an intro email plus follow-ups, with your deck and booking link. Link a flow to an ideal client to email its qualified leads."
        actions={
          <LinkButton href="/campaigns/new" variant="primary">
            <Icon name="plus" /> New outreach flow
          </LinkButton>
        }
      />
      {campaigns.length === 0 ? (
        <EmptyState
          title="No outreach flows yet"
          action={
            <LinkButton href="/campaigns/new" variant="primary">
              <Icon name="plus" /> Create your first flow
            </LinkButton>
          }
        >
          Write your introduction once. The agent personalizes it for every qualified lead and follows up until they reply.
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {campaigns.map((c) => {
            const n = counts.get(c.id);
            const linked = profiles.filter((p) => p.campaign_id === c.id);
            const steps = getSteps(c.id);
            return (
              <Link key={c.id} href={`/campaigns/${c.id}`} className="flex flex-col rounded-xl border border-hairline bg-surface p-4 transition hover:border-accent/50 sm:p-5">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="truncate text-base font-semibold text-ink">{c.name}</h2>
                  <div className="flex shrink-0 gap-1.5">
                    <Badge tone={c.active ? 'good' : 'neutral'}>{c.active ? 'Active' : 'Paused'}</Badge>
                    <Badge tone={c.auto_send ? 'accent' : 'neutral'}>{c.auto_send ? 'Auto-send' : 'Manual'}</Badge>
                  </div>
                </div>
                <p className="mt-1 truncate text-sm text-ink-2">{steps[0]?.subject || 'No emails yet'}</p>
                <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                  {[
                    ['Sent', n?.sent ?? 0],
                    ['In sequence', n?.queued ?? 0],
                    ['Replied', n?.replied ?? 0],
                  ].map(([label, v]) => (
                    <div key={label} className="rounded-lg bg-surface-2 px-1 py-2">
                      <dd className="text-base font-semibold text-ink">{v}</dd>
                      <dt className="text-[11px] text-ink-2">{label}</dt>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-xs text-ink-2">
                  {steps.length} email{steps.length === 1 ? '' : 's'} · up to {c.daily_limit}/day ·{' '}
                  {linked.length ? `Used by ${linked.map((p) => p.name).join(', ')}` : 'Not linked to an ideal client yet'}
                </p>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
