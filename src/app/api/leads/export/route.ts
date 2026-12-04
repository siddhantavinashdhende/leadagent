import { all, type Param } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const COLUMNS = [
  'Company', 'Website', 'Category', 'Industry', 'Address', 'City', 'Country', 'Company phone', 'Contact name', 'Title',
  'Email', 'Email status', 'Email source', 'Email evidence', 'Contact phone', 'LinkedIn', 'Fit score', 'Status',
  'Fit reason', 'Ideal client', 'Found via', 'Found at', 'Last contacted',
] as const;

function cell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // prevent spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(request: Request) {
  if (!(await isAuthenticated())) return new Response('Unauthorized', { status: 401 });
  const url = new URL(request.url);
  const clauses: string[] = [];
  const params: Param[] = [];
  const profile = Number(url.searchParams.get('profile'));
  if (profile) {
    clauses.push('l.profile_id = ?');
    params.push(profile);
  }
  const status = url.searchParams.get('status');
  if (status === 'ready') clauses.push("l.status = 'qualified' AND ct.email IS NOT NULL AND l.next_step IS NULL");
  else if (status === 'queued') clauses.push('l.next_step IS NOT NULL');
  else if (status) {
    clauses.push('l.status = ?');
    params.push(status);
  }
  const min = Number(url.searchParams.get('min'));
  if (min) {
    clauses.push('coalesce(l.score, 0) >= ?');
    params.push(min);
  }
  if (url.searchParams.get('email') === '1') clauses.push('ct.email IS NOT NULL');
  const role = url.searchParams.get('role');
  if (role && /^[a-z]+$/.test(role)) {
    clauses.push('EXISTS (SELECT 1 FROM contacts r WHERE r.company_id = l.company_id AND r.role = ?)');
    params.push(role);
  }
  const q = url.searchParams.get('q')?.trim();
  if (q) {
    clauses.push('(c.name LIKE ? OR c.domain LIKE ? OR ct.email LIKE ? OR ct.name LIKE ? OR c.city LIKE ?)');
    params.push(...Array(5).fill(`%${q}%`));
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const stamp = new Date().toISOString().slice(0, 10);
  if (url.searchParams.get('view') === 'people') return peopleCsv(where, params, stamp);
  const rows = all<Record<string, unknown>>(
    `SELECT c.name, c.website, c.category, c.industry, c.address, c.city, c.country, c.phone AS company_phone,
            ct.name AS contact_name, ct.title, ct.email, ct.email_status, ct.email_source, ct.email_evidence, ct.phone AS contact_phone,
            ct.linkedin_url, l.score, l.status, l.score_reason, p.name AS profile_name, c.source, l.created_at, l.last_contacted_at
     FROM leads l
     JOIN companies c ON c.id = l.company_id
     JOIN profiles p ON p.id = l.profile_id
     LEFT JOIN contacts ct ON ct.id = l.primary_contact_id
     ${where}
     ORDER BY l.id DESC LIMIT 50000`,
    ...params,
  );
  const lines = [COLUMNS.join(',')];
  for (const r of rows) lines.push(Object.values(r).map(cell).join(','));
  return csvResponse(lines, `leads-${stamp}.csv`);
}

const PEOPLE_COLUMNS = [
  'Company', 'Website', 'City', 'Person', 'Role', 'Title', 'Email', 'Email status', 'Email source', 'Email evidence',
  'Phone', 'LinkedIn', 'X', 'Other profiles', 'Will be emailed', 'Found via', 'Lead status', 'Fit score', 'Ideal client',
] as const;

function peopleCsv(where: string, params: Param[], stamp: string) {
  const rows = all<Record<string, unknown>>(
    `SELECT c.name AS company, c.website, c.city, p.name AS person, p.role, p.title, p.email, p.email_status, p.email_source,
            p.email_evidence, p.phone, p.linkedin_url, p.x_url, p.socials,
            CASE WHEN p.id = l.primary_contact_id THEN 'yes' ELSE '' END AS will_email, p.source, l.status, l.score, pr.name AS profile_name
     FROM leads l
     JOIN companies c ON c.id = l.company_id
     JOIN profiles pr ON pr.id = l.profile_id
     LEFT JOIN contacts ct ON ct.id = l.primary_contact_id
     JOIN contacts p ON p.company_id = c.id
     ${where}
     ORDER BY l.id DESC, p.role_rank DESC, p.id LIMIT 100000`,
    ...params,
  );
  const lines = [PEOPLE_COLUMNS.join(',')];
  for (const r of rows) {
    try {
      r.socials = Object.values(JSON.parse(String(r.socials ?? '{}')) as Record<string, string>).join(' ');
    } catch {
      r.socials = '';
    }
    lines.push(Object.values(r).map(cell).join(','));
  }
  return csvResponse(lines, `people-${stamp}.csv`);
}

function csvResponse(lines: string[], filename: string) {
  return new Response('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
}
