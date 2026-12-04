import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Card, Notice, PageHeader } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { get } from '@/lib/db';
import { campaignCounts, getCampaign, getSteps } from '@/lib/repo/campaigns';
import { listProfiles } from '@/lib/repo/profiles';
import { getSettings } from '@/lib/repo/settings';
import { CampaignForm } from '../CampaignForm';
import { TestEmailForm } from '../TestEmailForm';
import { queueReadyLeads, removeCampaign } from '../actions';
import { sampleVarsFor } from '../sample';

export const metadata: Metadata = { title: 'Outreach flow' };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> }) {
  await requireAuth();
  const { id } = await params;
  const { saved } = await searchParams;
  const campaign = getCampaign(Number(id));
  if (!campaign) notFound();
  const steps = getSteps(campaign.id);
  const settings = getSettings();
  const counts = campaignCounts().get(campaign.id);
  const linked = listProfiles().filter((p) => p.campaign_id === campaign.id);
  const ready =
    get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM leads l JOIN profiles p ON p.id = l.profile_id
       WHERE p.campaign_id = ? AND l.status = 'qualified' AND l.next_step IS NULL AND l.primary_contact_id IS NOT NULL`,
      campaign.id,
    )?.n ?? 0;

  return (
    <>
      <PageHeader
        title={campaign.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={campaign.active ? 'good' : 'neutral'}>{campaign.active ? 'Active' : 'Paused'}</Badge>
            <Badge tone={campaign.auto_send ? 'accent' : 'neutral'}>{campaign.auto_send ? 'Auto-send' : 'Manual'}</Badge>
            <span>
              {counts?.sent ?? 0} sent · {counts?.queued ?? 0} in sequence · {counts?.replied ?? 0} replied
            </span>
          </span>
        }
        actions={
          ready > 0 ? (
            <form action={queueReadyLeads}>
              <input type="hidden" name="id" value={campaign.id} />
              <SubmitButton variant="primary" pendingText="Queuing…">
                <Icon name="mail" /> Queue {ready} ready lead{ready === 1 ? '' : 's'}
              </SubmitButton>
            </form>
          ) : null
        }
      />
      <div className="flex flex-col gap-4">
        {saved ? <Notice tone="good">Saved.</Notice> : null}
        {linked.length === 0 ? (
          <Notice tone="warning">
            No ideal client uses this flow yet, so nothing will be sent.{' '}
            <Link href="/profiles" className="font-medium text-link hover:underline">
              Link it to an ideal client
            </Link>
            .
          </Notice>
        ) : (
          <p className="text-sm text-ink-2">
            Used by{' '}
            {linked.map((p, i) => (
              <span key={p.id}>
                {i > 0 ? ', ' : ''}
                <Link href={`/profiles/${p.id}`} className="text-link hover:underline">
                  {p.name}
                </Link>
              </span>
            ))}
            .
          </p>
        )}
        <Card>
          <CampaignForm campaign={campaign} steps={steps.map((s) => ({ delay_days: s.delay_days, subject: s.subject, body: s.body }))} sampleVars={sampleVarsFor(settings, campaign)} />
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Send a test" description="Uses sample lead data so you can check formatting and links in a real inbox.">
            <TestEmailForm campaignId={campaign.id} steps={steps.length} defaultTo={settings.sender_email} />
          </Card>
          <Card title="Delete outreach flow">
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink-2">Stops all pending emails from this flow. Sent-email history stays on each lead.</p>
              <form action={removeCampaign}>
                <input type="hidden" name="id" value={campaign.id} />
                <SubmitButton variant="danger" pendingText="Deleting…" confirm={`Delete “${campaign.name}”? Pending emails will not be sent.`}>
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
