import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge, EmptyState, PageHeader, cx } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { recentActivity } from '@/lib/repo/activity';
import { getSettings } from '@/lib/repo/settings';
import { formatDateTime } from '@/lib/util';

export const metadata: Metadata = { title: 'Activity' };

const KINDS = ['discovery', 'crawl', 'analysis', 'email', 'inbox', 'system'] as const;
const LEVEL_TONE = { info: 'neutral', success: 'good', warn: 'warning', error: 'critical' } as const;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ kind?: string; level?: string }> }) {
  await requireAuth();
  const { kind, level } = await searchParams;
  const validKind = KINDS.includes(kind as (typeof KINDS)[number]) ? kind : undefined;
  const validLevel = level && level in LEVEL_TONE ? level : undefined;
  const rows = recentActivity(300, validKind, validLevel);
  const tz = getSettings().timezone;
  const chip = (label: string, href: string, active: boolean) => (
    <Link key={href} href={href} className={cx('rounded-full border px-3 py-1 text-xs font-medium', active ? 'border-accent bg-accent-soft text-ink' : 'border-hairline text-ink-2 hover:bg-surface-2')}>
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader title="Activity" description="Everything the agent did, newest first." />
      <div className="mb-4 flex flex-wrap gap-2">
        {chip('All', '/activity', !validKind && !validLevel)}
        {KINDS.map((k) => chip(k.charAt(0).toUpperCase() + k.slice(1), `/activity?kind=${k}`, validKind === k))}
        {chip('Problems', '/activity?level=error', validLevel === 'error')}
        {chip('Warnings', '/activity?level=warn', validLevel === 'warn')}
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No activity">Start the agent and create an ideal client to see it work.</EmptyState>
      ) : (
        <ul className="divide-y divide-hairline rounded-xl border border-hairline bg-surface">
          {rows.map((a) => (
            <li key={a.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
              <div className="flex shrink-0 items-center gap-2 sm:w-48">
                <Badge tone={LEVEL_TONE[a.level]} className="capitalize">
                  {a.kind}
                </Badge>
                <span className="text-xs text-ink-2">{formatDateTime(a.created_at, tz)}</span>
              </div>
              <p className="min-w-0 break-words text-sm text-ink">
                {a.message}
                {a.lead_id ? (
                  <>
                    {' '}
                    <Link href={`/leads/${a.lead_id}`} className="text-link hover:underline">
                      View lead
                    </Link>
                  </>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
