import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/icons';
import { SubmitButton } from '@/components/SubmitButton';
import { Badge, Card, EmailStatusBadge, ExternalLink, KeyValue, LeadStatusBadge, Notice, PageHeader, ScorePill } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { composeForLead, templateVars } from '@/lib/mail/compose';
import { getCampaign, getStep, listCampaigns } from '@/lib/repo/campaigns';
import { contactsForCompany, getCompany, getContact, getLead, getMessage, messagesForLead } from '@/lib/repo/leads';
import { getProfile } from '@/lib/repo/profiles';
import { getSettings } from '@/lib/repo/settings';
import type { Socials } from '@/lib/types';
import { isTargetPerson, roleLabel } from '@/lib/roles';
import { formatDateTime, jsonParse, safeHref, timeAgo } from '@/lib/util';
import { doNotContact, deleteLead, markNotAFit, markReplied, reanalyze, setPrimaryContact, stopLeadSequence } from '../actions';
import { AddContactForm, StartSequenceForm } from '../LeadForms';

export const metadata: Metadata = { title: 'Lead' };

const SOURCE_NAMES: Record<string, string> = {
  osm: 'OpenStreetMap',
  google_places: 'Google Maps',
  web_search: 'Web search',
  linkedin: 'LinkedIn search result',
  x: 'X search result',
  website: 'Company website',
  manual: 'Added manually',
  hunter: 'Hunter.io',
};

const EMAIL_SOURCE: Record<string, string> = {
  published: 'Published on their site',
  directory: 'Listed in a directory or database',
  inferred: "Guessed from the company's email format",
};

function Hidden({ leadId }: { leadId: number }) {
  return <input type="hidden" name="lead_id" value={leadId} />;
}

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAuth();
  const { id } = await params;
  const lead = getLead(Number(id));
  if (!lead) notFound();
  const company = getCompany(lead.company_id);
  if (!company) notFound();
  const profile = getProfile(lead.profile_id);
  const contacts = contactsForCompany(company.id);
  const primary = lead.primary_contact_id ? getContact(lead.primary_contact_id) : undefined;
  const messages = messagesForLead(lead.id);
  const settings = getSettings();
  const campaigns = listCampaigns();
  const campaign = lead.campaign_id ? getCampaign(lead.campaign_id) : profile?.campaign_id ? getCampaign(profile.campaign_id) : undefined;
  const socials = jsonParse<Socials>(company.socials, {});
  const closed = ['replied', 'unsubscribed', 'bounced', 'do_not_contact'].includes(lead.status);

  let preview: { subject: string; text: string; step: number } | null = null;
  if (campaign && primary?.email && !closed) {
    const stepOrder = lead.next_step ?? (messages.length ? 0 : 1);
    const step = stepOrder ? getStep(campaign.id, stepOrder) : undefined;
    if (step) {
      const first = stepOrder > 1 ? getMessage(lead.id, 1) : undefined;
      const email = composeForLead(step, templateVars(lead, company, primary, campaign, settings), settings, first?.subject);
      preview = { subject: email.subject, text: email.text, step: stepOrder };
    }
  }

  return (
    <>
      <div className="mb-3">
        <Link href="/leads" className="text-sm text-link hover:underline">
          ← All leads
        </Link>
      </div>
      <PageHeader
        title={company.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <LeadStatusBadge status={lead.status} />
            <ScorePill score={lead.score} />
            <span>
              Found {timeAgo(lead.created_at)} for{' '}
              {profile ? (
                <Link href={`/profiles/${profile.id}`} className="text-link hover:underline">
                  {profile.name}
                </Link>
              ) : (
                'a deleted profile'
              )}
            </span>
          </span>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Card title="Why it fits">
            {lead.status === 'pending' ? (
              <p className="text-sm text-ink-2">The agent is still researching this company.</p>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-ink">{lead.score_reason ?? '—'}</p>
                {lead.ai_opener ? (
                  <div className="rounded-lg bg-surface-2 px-3 py-2.5">
                    <p className="text-xs font-medium text-ink-2">Personalized first line</p>
                    <p className="mt-0.5 text-sm text-ink">{lead.ai_opener}</p>
                  </div>
                ) : null}
              </div>
            )}
          </Card>

          <Card title="Company">
            <dl className="-my-2 divide-y divide-hairline">
              <KeyValue label="Website">{company.website ? <ExternalLink href={safeHref(company.website)}>{company.domain ?? company.website}</ExternalLink> : null}</KeyValue>
              <KeyValue label="What they do">{company.summary}</KeyValue>
              <KeyValue label="Category">{[company.category, company.industry].filter(Boolean).join(' · ') || null}</KeyValue>
              <KeyValue label="Address">{company.address ?? ([company.city, company.country].filter(Boolean).join(', ') || null)}</KeyValue>
              <KeyValue label="Phone">{company.phone ? <a href={`tel:${company.phone.replace(/\s/g, '')}`} className="text-link hover:underline">{company.phone}</a> : null}</KeyValue>
              <KeyValue label="Social">
                {Object.keys(socials).length ? (
                  <span className="flex flex-wrap gap-x-3 gap-y-1">
                    {(Object.entries(socials) as [string, string][]).map(([k, v]) => (
                      <ExternalLink key={k} href={safeHref(v)}>
                        {k === 'x' ? 'X' : k.charAt(0).toUpperCase() + k.slice(1)}
                      </ExternalLink>
                    ))}
                  </span>
                ) : null}
              </KeyValue>
              <KeyValue label="Found via">
                <span className="flex flex-wrap items-center gap-2">
                  {SOURCE_NAMES[company.source] ?? company.source}
                  {company.source_url ? <ExternalLink href={safeHref(company.source_url)}>source</ExternalLink> : null}
                </span>
              </KeyValue>
              {company.error ? <KeyValue label="Research note">{company.error}</KeyValue> : null}
            </dl>
          </Card>

          <Card
            title="People"
            description="Everyone found at this company, with where each detail came from. Guessed emails are only used if you allow them in the outreach flow."
          >
            {contacts.length ? (
              <ul className="-my-2 divide-y divide-hairline">
                {contacts.map((c) => {
                  const others = jsonParse<Record<string, string>>(c.socials, {});
                  const profiles: [string, string | null][] = [
                    ['LinkedIn', c.linkedin_url],
                    ['X', c.x_url],
                    ...Object.entries(others).map(([k, v]) => [k.charAt(0).toUpperCase() + k.slice(1), v] as [string, string]),
                  ];
                  const wanted = profile ? isTargetPerson(c, profile) : false;
                  return (
                    <li key={c.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                          {c.name ?? (c.email ? 'General inbox' : 'Unknown')}
                          {roleLabel(c.role) ? <Badge tone={wanted ? 'accent' : 'neutral'}>{roleLabel(c.role)}</Badge> : null}
                          {wanted && !roleLabel(c.role) ? <Badge tone="accent">Wanted role</Badge> : null}
                          {c.id === lead.primary_contact_id ? <Badge tone="good">Will be emailed</Badge> : null}
                        </p>
                        {c.title ? <p className="text-xs text-ink-2">{c.title}</p> : null}
                        {c.email ? (
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                            <a href={`mailto:${c.email}`} className="break-all text-link hover:underline">
                              {c.email}
                            </a>
                            <EmailStatusBadge status={c.email_status} />
                            {c.email_type === 'role' ? <Badge>General inbox</Badge> : null}
                          </p>
                        ) : null}
                        {c.phone ? (
                          <p className="mt-1 text-sm">
                            <a href={`tel:${c.phone.replace(/\s/g, '')}`} className="text-link hover:underline">
                              {c.phone}
                            </a>
                          </p>
                        ) : null}
                        {profiles.some(([, url]) => url) ? (
                          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                            {profiles.map(([label, url]) =>
                              url && safeHref(url) ? (
                                <ExternalLink key={label} href={safeHref(url)}>
                                  {label}
                                </ExternalLink>
                              ) : null,
                            )}
                          </p>
                        ) : null}
                        <p className="mt-1 text-xs text-ink-2">
                          {[
                            c.email ? `Email: ${c.email_source ? EMAIL_SOURCE[c.email_source] ?? c.email_source : 'found'}` : null,
                            `Found via ${SOURCE_NAMES[c.source ?? ''] ?? c.source ?? 'research'}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          {c.email_evidence && safeHref(c.email_evidence) ? (
                            <>
                              {' · '}
                              <ExternalLink href={safeHref(c.email_evidence)}>email source</ExternalLink>
                            </>
                          ) : c.email_evidence ? (
                            ` · ${c.email_evidence}`
                          ) : null}
                          {c.profile_evidence && safeHref(c.profile_evidence) && c.profile_evidence !== c.linkedin_url ? (
                            <>
                              {' · '}
                              <ExternalLink href={safeHref(c.profile_evidence)}>where they were found</ExternalLink>
                            </>
                          ) : null}
                        </p>
                      </div>
                      {c.email && c.id !== lead.primary_contact_id && c.email_status !== 'invalid' ? (
                        <form action={setPrimaryContact} className="shrink-0">
                          <Hidden leadId={lead.id} />
                          <input type="hidden" name="contact_id" value={c.id} />
                          <SubmitButton size="sm" variant="secondary" pendingText="…">
                            Email this one
                          </SubmitButton>
                        </form>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-ink-2">No people found yet.</p>
            )}
            {company.people_status === 'pending' ? <p className="mt-3 text-xs text-ink-2">Searching for founders and other decision makers…</p> : null}
            <details className="mt-4 border-t border-hairline pt-3">
              <summary className="cursor-pointer text-sm font-medium text-link">Add a person you know</summary>
              <div className="mt-3">
                <AddContactForm leadId={lead.id} />
              </div>
            </details>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="Outreach">
            <div className="flex flex-col gap-3 text-sm">
              {lead.next_step ? (
                <p className="text-ink">
                  Email {lead.next_step} of <span className="font-medium">{campaign?.name ?? 'the flow'}</span> is scheduled {lead.next_send_at ? formatDateTime(lead.next_send_at, settings.timezone) : 'soon'}{' '}
                  <span className="text-ink-2">(sent inside your sending hours)</span>.
                </p>
              ) : closed ? (
                <p className="text-ink">No more emails will be sent to this lead.</p>
              ) : messages.some((m) => m.status === 'sent') ? (
                <p className="text-ink">The sequence has finished.</p>
              ) : (
                <p className="text-ink-2">Not in a sequence.</p>
              )}
              {!lead.next_step && !closed ? (
                <StartSequenceForm leadId={lead.id} campaigns={campaigns.map((c) => ({ id: c.id, name: c.name }))} defaultCampaign={campaign?.id ?? null} />
              ) : null}
              <div className="flex flex-wrap gap-2">
                {lead.next_step ? (
                  <form action={stopLeadSequence}>
                    <Hidden leadId={lead.id} />
                    <SubmitButton size="sm" variant="secondary" pendingText="…">
                      Stop sequence
                    </SubmitButton>
                  </form>
                ) : null}
                {lead.status !== 'replied' && messages.length ? (
                  <form action={markReplied}>
                    <Hidden leadId={lead.id} />
                    <SubmitButton size="sm" variant="secondary" pendingText="…">
                      Mark as replied
                    </SubmitButton>
                  </form>
                ) : null}
                {lead.status !== 'do_not_contact' ? (
                  <form action={doNotContact}>
                    <Hidden leadId={lead.id} />
                    <SubmitButton size="sm" variant="ghost" pendingText="…" confirm="Never email this company's addresses again?">
                      Do not contact
                    </SubmitButton>
                  </form>
                ) : null}
              </div>
            </div>
          </Card>

          {preview ? (
            <Card title={`Next email (${preview.step})`} description={`To ${primary?.email}`}>
              <p className="text-sm font-semibold text-ink">{preview.subject}</p>
              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-ink">{preview.text}</pre>
            </Card>
          ) : null}

          {messages.length ? (
            <Card title="Emails">
              <ul className="-my-2 divide-y divide-hairline">
                {messages.map((m) => (
                  <li key={m.id} className="py-2.5 text-sm">
                    <p className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-ink">{m.subject}</span>
                      <Badge tone={m.status === 'sent' ? 'good' : m.status === 'failed' ? 'critical' : 'neutral'}>{m.status === 'sent' ? 'Sent' : m.status === 'failed' ? 'Failed' : 'Sending'}</Badge>
                    </p>
                    <p className="text-xs text-ink-2">
                      Email {m.step_order} to {m.to_email}
                      {m.sent_at ? ` · ${formatDateTime(m.sent_at, settings.timezone)}` : ''}
                    </p>
                    {m.error ? <p className="mt-1 text-xs text-critical-text">{m.error}</p> : null}
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-link">Show text</summary>
                      <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-xs text-ink">{m.body}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card title="Research">
            <div className="flex flex-col gap-2">
              {lead.status === 'pending' ? <Notice>Scoring is in progress.</Notice> : null}
              <form action={reanalyze}>
                <Hidden leadId={lead.id} />
                <input type="hidden" name="recrawl" value="1" />
                <SubmitButton size="sm" variant="secondary" pendingText="…" className="w-full">
                  <Icon name="refresh" className="h-3.5 w-3.5" /> Re-read website and rescore
                </SubmitButton>
              </form>
              {lead.status !== 'disqualified' && !closed ? (
                <form action={markNotAFit}>
                  <Hidden leadId={lead.id} />
                  <SubmitButton size="sm" variant="ghost" pendingText="…" className="w-full">
                    Mark as not a fit
                  </SubmitButton>
                </form>
              ) : null}
              <form action={deleteLead}>
                <Hidden leadId={lead.id} />
                <SubmitButton size="sm" variant="danger" pendingText="…" className="w-full" confirm="Delete this lead? It may be found again by a later search.">
                  <Icon name="trash" className="h-3.5 w-3.5" /> Delete lead
                </SubmitButton>
              </form>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
