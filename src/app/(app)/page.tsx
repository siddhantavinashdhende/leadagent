import Link from 'next/link';
import { DailyBars } from '@/components/DailyBars';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Card, LeadStatusBadge, Notice, PageHeader, ScorePill, StatTile, cx } from '@/components/ui';
import { agentStatus } from '@/lib/agent-status';
import { requireAuth } from '@/lib/auth';
import { integrationStatus } from '@/lib/env';
import { recentActivity } from '@/lib/repo/activity';
import { listCampaigns } from '@/lib/repo/campaigns';
import { listLeads } from '@/lib/repo/leads';
import { listProfiles } from '@/lib/repo/profiles';
import { getSettings, senderReady } from '@/lib/repo/settings';
import { dailyCounts, dashboardStats, outboxSummary } from '@/lib/repo/stats';
import { timeAgo } from '@/lib/util';
import { toggleAgent } from './actions';

const LEVEL_TONE = { info: 'neutral', success: 'good', warn: 'warning', error: 'critical' } as const;

export default async function DashboardPage() {
  await requireAuth();
  const settings = getSettings();
  const stats = dashboardStats(settings.timezone);
  const daily = dailyCounts(14);
  const status = agentStatus();
  const outbox = outboxSummary();
  const integrations = integrationStatus();
  const profiles = listProfiles();
  const campaigns = listCampaigns();
  const activity = recentActivity(10);
  const latest = listLeads({ status: 'qualified', limit: 6 });

  const checklist = [
    { done: profiles.length > 0, label: 'Describe an ideal client', href: '/profiles/new' },
    { done: campaigns.length > 0, label: 'Create an outreach flow with your template, deck and calendar link', href: '/campaigns/new' },
    { done: profiles.some((p) => p.campaign_id), label: 'Link an outreach flow to an ideal client', href: '/profiles' },
    { done: senderReady(settings), label: 'Add your sender name, email and postal address', href: '/settings' },
    { done: integrations.smtp, label: 'Connect an email account for sending (SMTP)', href: '/settings#integrations' },
    { done: Boolean(integrations.search), label: 'Connect web search to find company websites and LinkedIn profiles (recommended)', href: '/settings#integrations' },
    { done: integrations.imap, label: 'Connect your inbox so replies and bounces stop follow-ups (recommended)', href: '/settings#integrations' },
  ];
  const pending = checklist.filter((c) => !c.done);
  const replyRate = stats.contacted ? Math.round((stats.replied / stats.contacted) * 100) : 0;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Your agent searches for new prospects around the clock, researches them, and emails the ones that fit."
        actions={
          <form action={toggleAgent}>
            <SubmitButton variant={settings.agent_paused ? 'primary' : 'secondary'} pendingText="Saving…">
              <Icon name={settings.agent_paused ? 'play' : 'pause'} />
              {settings.agent_paused ? 'Resume agent' : 'Pause agent'}
            </SubmitButton>
          </form>
        }
      />

      <div className="flex flex-col gap-4">
        {status.state === 'offline' ? (
          <Notice tone="critical">
            The background agent is not running, so no new leads are found and no emails are sent. Start it with{' '}
            <code className="font-mono text-xs">npm run dev</code> (development) or <code className="font-mono text-xs">npm start</code> (production).
            {status.heartbeat ? ` Last seen ${timeAgo(status.heartbeat.at)}.` : ''}
          </Notice>
        ) : null}
        {outbox.blocked && outbox.due > 0 ? (
          <Notice tone="warning">
            {outbox.due} email{outbox.due === 1 ? ' is' : 's are'} waiting to send. {outbox.blocked}{' '}
            <Link href="/settings" className="font-medium text-link hover:underline">
              Open settings
            </Link>
          </Notice>
        ) : null}

        {pending.length ? (
          <Card title="Finish setup" description={`${checklist.length - pending.length} of ${checklist.length} done`}>
            <ul className="grid gap-2 sm:grid-cols-2">
              {checklist.map((item) => (
                <li key={item.label}>
                  <Link href={item.href} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                    <span
                      className={cx(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                        item.done ? 'border-good bg-good text-white' : 'border-hairline',
                      )}
                    >
                      {item.done ? <Icon name="check" className="h-3 w-3" /> : null}
                    </span>
                    <span className={item.done ? 'text-ink-2 line-through' : 'text-ink'}>{item.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <StatTile label="Leads found" value={stats.leads} note={`${stats.newToday} today`} />
          <StatTile label="Qualified" value={stats.qualified} note={`${stats.readyToSend} ready to send`} />
          <StatTile label="In outreach" value={stats.queued} note={`${outbox.due} due now`} />
          <StatTile label="Emails sent" value={stats.sentTotal} note={`${stats.sentToday} today`} />
          <StatTile label="Replies" value={stats.replied} note={stats.contacted ? `${replyRate}% of contacted` : 'No emails yet'} className="col-span-2 md:col-span-1" />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <DailyBars title="New leads per day" data={daily.map((d) => ({ day: d.day, value: d.leads }))} unit="leads" />
          <DailyBars title="Emails sent per day" data={daily.map((d) => ({ day: d.day, value: d.sent }))} unit="emails" />
        </div>

        <div className="grid gap-4 lg:grid-cols-5">
          <Card
            className="lg:col-span-3"
            title="Latest qualified leads"
            actions={
              <Link href="/leads?status=qualified" className="text-xs font-medium text-link hover:underline">
                View all
              </Link>
            }
          >
            {latest.length ? (
              <ul className="-my-2 divide-y divide-hairline">
                {latest.map((l) => (
                  <li key={l.id}>
                    <Link href={`/leads/${l.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:opacity-80">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{l.company_name}</p>
                        <p className="truncate text-xs text-ink-2">
                          {[l.contact_name, l.email ?? 'no email yet', l.city].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <ScorePill score={l.score} />
                        <span className="hidden sm:inline">
                          <LeadStatusBadge status={l.status} />
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">Qualified leads will appear here once the agent finishes researching them.</p>
            )}
          </Card>

          <Card
            className="lg:col-span-2"
            title="Agent activity"
            description={`Status: ${status.label}${status.heartbeat ? ` · seen ${timeAgo(status.heartbeat.at)}` : ''} · ${stats.crawlQueue} to research · ${stats.analysisQueue} to score`}
            actions={
              <Link href="/activity" className="text-xs font-medium text-link hover:underline">
                View log
              </Link>
            }
          >
            {activity.length ? (
              <ul className="flex flex-col gap-2.5">
                {activity.map((a) => (
                  <li key={a.id} className="flex items-start gap-2 text-sm">
                    <Badge tone={LEVEL_TONE[a.level]} className="mt-0.5 shrink-0 capitalize">
                      {a.kind}
                    </Badge>
                    <div className="min-w-0">
                      <p className="break-words text-ink">{a.message}</p>
                      <p className="text-xs text-ink-2">{timeAgo(a.created_at)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">Nothing yet. Activity appears once the agent starts.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
