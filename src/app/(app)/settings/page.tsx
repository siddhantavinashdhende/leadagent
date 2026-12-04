import type { Metadata } from 'next';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Card, PageHeader, cx } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { config, integrationStatus } from '@/lib/env';
import { listSuppressions } from '@/lib/repo/leads';
import { getSettings } from '@/lib/repo/settings';
import { timeAgo } from '@/lib/util';
import { removeSuppressionAction } from './actions';
import { SettingsForm, SmtpTestForm, SuppressionForm } from './SettingsForms';

export const metadata: Metadata = { title: 'Settings' };

function Integration({ ok, name, detail, env, optional }: { ok: boolean; name: string; detail: string; env: string; optional?: boolean }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span className={cx('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', ok ? 'border-good bg-good text-white' : 'border-hairline')}>
        {ok ? <Icon name="check" className="h-3 w-3" /> : null}
      </span>
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {name}
          {ok ? <Badge tone="good">Connected</Badge> : <Badge tone={optional ? 'neutral' : 'warning'}>{optional ? 'Optional' : 'Not set'}</Badge>}
        </p>
        <p className="text-xs text-ink-2">{detail}</p>
        <p className="mt-0.5 break-words font-mono text-[11px] text-ink-2">{env}</p>
      </div>
    </li>
  );
}

export default async function SettingsPage() {
  await requireAuth();
  const settings = getSettings();
  const i = integrationStatus();
  const suppressions = listSuppressions(300);
  return (
    <>
      <PageHeader title="Settings" description="Your sender identity, sending limits and connected services." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <SettingsForm settings={settings} />
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card title="Connected services" description="Set these in the .env file, then restart the app." className="scroll-mt-6" >
            <div id="integrations" />
            <ul className="-my-3 divide-y divide-hairline">
              <Integration ok={i.smtp} name="Sending email (SMTP)" detail="Any mailbox provider: Google Workspace, Microsoft 365, Zoho, or a sending service." env="SMTP_HOST · SMTP_PORT · SMTP_USER · SMTP_PASS" />
              <Integration ok={i.imap} optional name="Reply and bounce detection (IMAP)" detail="Stops follow-ups when someone replies, bounces or asks to unsubscribe." env="IMAP_HOST · IMAP_USER · IMAP_PASS" />
              <Integration ok={Boolean(i.search)} optional name="Web search" detail={i.search ? `Using ${i.search}.` : 'Finds company websites and public LinkedIn/X profiles. SearXNG is free and self-hosted.'} env="SEARXNG_URL or BRAVE_API_KEY or SERPER_API_KEY" />
              <Integration ok={i.googlePlaces} optional name="Google Maps" detail="Official Places API. OpenStreetMap works without it." env="GOOGLE_PLACES_API_KEY" />
              <Integration
                ok={i.hunter}
                optional
                name="Email finder (Hunter.io)"
                detail="Adds named staff with roles, confirmed emails, phones and LinkedIn/X profiles for each company. Free plan available; daily use is capped."
                env="HUNTER_API_KEY · HUNTER_DAILY_LIMIT"
              />
              <Integration ok={i.ai} optional name="AI research (Claude)" detail={i.ai ? `Model ${i.aiModel}. Plans searches, scores fit, finds decision makers and writes a personal first line.` : 'Without it, rule-based scoring is used.'} env="ANTHROPIC_API_KEY · ANTHROPIC_MODEL" />
              <Integration ok={i.publicUrl} optional name="Public app URL" detail={i.publicUrl ? config.appUrl() : 'Needed for one-click unsubscribe links and hosted deck links. Without it, recipients unsubscribe by replying.'} env="APP_URL" />
            </ul>
            {i.smtp ? (
              <div className="mt-4 border-t border-hairline pt-3">
                <SmtpTestForm />
              </div>
            ) : null}
          </Card>

          <Card title="Do-not-contact list" description="These addresses and domains are never emailed. Unsubscribes and bounces are added automatically.">
            <SuppressionForm />
            {suppressions.length ? (
              <ul className="mt-3 max-h-80 divide-y divide-hairline overflow-auto">
                {suppressions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink">{s.value}</p>
                      <p className="text-xs text-ink-2">
                        {s.reason} · {timeAgo(s.created_at)}
                      </p>
                    </div>
                    <form action={removeSuppressionAction}>
                      <input type="hidden" name="id" value={s.id} />
                      <SubmitButton size="sm" variant="ghost" pendingText="…" confirm={`Allow emailing ${s.value} again?`}>
                        Remove
                      </SubmitButton>
                    </form>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-2">Empty.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
