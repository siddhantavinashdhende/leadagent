import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { EmailStatusBadge, EmptyState, Input, LEAD_STATUS_OPTIONS, LeadStatusBadge, PageHeader, ScorePill, Select, buttonClass } from '@/components/ui';
import { requireAuth } from '@/lib/auth';
import { countLeads, listLeads, type LeadFilters } from '@/lib/repo/leads';
import { listProfiles } from '@/lib/repo/profiles';
import { ROLE_OPTIONS, roleLabel } from '@/lib/roles';
import { timeAgo } from '@/lib/util';

export const metadata: Metadata = { title: 'Leads' };

const PAGE_SIZE = 50;

type Search = { q?: string; profile?: string; status?: string; min?: string; email?: string; role?: string; page?: string };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAuth();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const filters: LeadFilters = {
    q: sp.q?.trim() || undefined,
    profileId: Number(sp.profile) || undefined,
    status: sp.status || undefined,
    minScore: Number(sp.min) || undefined,
    hasEmail: sp.email === '1',
    role: ROLE_OPTIONS.some((r) => r.key === sp.role) ? sp.role : undefined,
  };
  const total = countLeads(filters);
  const leads = listLeads({ ...filters, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  const profiles = listProfiles();
  const qs = (patch: Partial<Search>) => {
    const p = new URLSearchParams();
    const merged = { ...sp, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, String(v));
    return p.toString();
  };
  const exportQs = qs({ page: undefined });
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <>
      <PageHeader
        title="Leads"
        description="Every business the agent found, with the best contact, email check and fit score."
        actions={
          <>
            <a href={`/api/leads/export${exportQs ? `?${exportQs}` : ''}`} className={buttonClass('secondary')}>
              <Icon name="download" /> Export leads
            </a>
            <a href={`/api/leads/export?view=people${exportQs ? `&${exportQs}` : ''}`} className={buttonClass('secondary')}>
              <Icon name="download" /> Export people
            </a>
          </>
        }
      />

      <form className="mb-4 grid gap-2 rounded-xl border border-hairline bg-surface p-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto_auto_auto]" role="search">
        <Input name="q" defaultValue={sp.q} placeholder="Search company, email, person, city" aria-label="Search leads" />
        <Select name="profile" defaultValue={sp.profile ?? ''} aria-label="Ideal client">
          <option value="">All ideal clients</option>
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select name="status" defaultValue={sp.status ?? ''} aria-label="Status">
          <option value="">Any status</option>
          <option value="ready">Ready to send</option>
          <option value="queued">In a sequence</option>
          {LEAD_STATUS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select name="role" defaultValue={sp.role ?? ''} aria-label="Person found">
          <option value="">Any people</option>
          {ROLE_OPTIONS.map((r) => (
            <option key={r.key} value={r.key}>
              Has {r.label.toLowerCase()}
            </option>
          ))}
        </Select>
        <Select name="min" defaultValue={sp.min ?? ''} aria-label="Minimum score">
          <option value="">Any score</option>
          <option value="50">50+</option>
          <option value="70">70+</option>
          <option value="85">85+</option>
        </Select>
        <label className="flex h-10 items-center gap-2 px-1 text-sm text-ink">
          <input type="checkbox" name="email" value="1" defaultChecked={sp.email === '1'} className="h-4 w-4 accent-[var(--accent-strong)]" />
          Has email
        </label>
        <button type="submit" className={buttonClass('primary')}>
          Filter
        </button>
      </form>

      <p className="mb-3 text-sm text-ink-2">
        {total.toLocaleString('en-US')} lead{total === 1 ? '' : 's'}
        {pages > 1 ? ` · page ${page} of ${pages}` : ''}
      </p>

      {leads.length === 0 ? (
        <EmptyState title="No leads match">
          {total === 0 && !filters.q && !filters.status ? 'Leads appear here as the agent finds them. Make sure an ideal client is active and the agent is running.' : 'Try clearing a filter.'}
        </EmptyState>
      ) : (
        <>
          {/* Phone layout: cards */}
          <ul className="flex flex-col gap-2 md:hidden">
            {leads.map((l) => (
              <li key={l.id}>
                <Link href={`/leads/${l.id}`} className="block rounded-xl border border-hairline bg-surface p-3.5 active:bg-surface-2">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate font-medium text-ink">{l.company_name}</p>
                    <ScorePill score={l.score} />
                  </div>
                  <p className="mt-0.5 truncate text-sm text-ink-2">
                    {[l.contact_name, roleLabel(l.contact_role) ?? l.contact_title].filter(Boolean).join(', ') || l.category || '—'}
                    {l.people > 1 ? ` · ${l.people} people` : ''}
                  </p>
                  <p className="mt-0.5 truncate text-sm text-ink">{l.email ?? <span className="text-ink-2">No email yet</span>}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <LeadStatusBadge status={l.status} />
                    {l.email ? <EmailStatusBadge status={l.email_status} /> : null}
                    <span className="text-xs text-ink-2">{[l.city, timeAgo(l.created_at)].filter(Boolean).join(' · ')}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          {/* Tablet/desktop layout: table */}
          <div className="hidden overflow-x-auto rounded-xl border border-hairline bg-surface md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-hairline text-left text-xs text-ink-2">
                  <th className="px-4 py-2.5 font-medium">Company</th>
                  <th className="px-4 py-2.5 font-medium">Contact</th>
                  <th className="px-4 py-2.5 font-medium">Email</th>
                  <th className="px-4 py-2.5 font-medium">Score</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Found</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {leads.map((l) => (
                  <tr key={l.id} className="hover:bg-surface-2">
                    <td className="max-w-[240px] px-4 py-2.5">
                      <Link href={`/leads/${l.id}`} className="block truncate font-medium text-ink hover:underline">
                        {l.company_name}
                      </Link>
                      <span className="block truncate text-xs text-ink-2">{[l.category, l.city].filter(Boolean).join(' · ') || l.profile_name}</span>
                    </td>
                    <td className="max-w-[200px] px-4 py-2.5">
                      <span className="block truncate text-ink">
                        {l.contact_name ?? '—'}
                        {roleLabel(l.contact_role) ? <span className="ml-1.5 text-xs text-ink-2">· {roleLabel(l.contact_role)}</span> : null}
                      </span>
                      <span className="block truncate text-xs text-ink-2">
                        {[l.contact_title ?? l.contact_phone ?? l.company_phone, l.people > 1 ? `${l.people} people found` : null].filter(Boolean).join(' · ')}
                      </span>
                    </td>
                    <td className="max-w-[240px] px-4 py-2.5">
                      {l.email ? (
                        <div className="flex flex-col items-start gap-1">
                          <span className="block max-w-full truncate text-ink">{l.email}</span>
                          <EmailStatusBadge status={l.email_status} />
                        </div>
                      ) : (
                        <span className="text-ink-2">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      <ScorePill score={l.score} />
                    </td>
                    <td className="px-4 py-2.5">
                      <LeadStatusBadge status={l.status} />
                      {l.next_step ? <span className="mt-1 block text-xs text-ink-2">Email {l.next_step} {timeAgo(l.next_send_at)}</span> : null}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-ink-2">{timeAgo(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {pages > 1 ? (
            <nav className="mt-4 flex items-center justify-between gap-2" aria-label="Pagination">
              {page > 1 ? (
                <Link href={`/leads?${qs({ page: String(page - 1) })}`} className={buttonClass('secondary', 'sm')}>
                  Previous
                </Link>
              ) : (
                <span />
              )}
              {page < pages ? (
                <Link href={`/leads?${qs({ page: String(page + 1) })}`} className={buttonClass('secondary', 'sm')}>
                  Next
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
