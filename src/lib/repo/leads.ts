import { all, get, run, type Param } from '../db';
import { nameKey } from '../names';
import { classifyRole } from '../roles';
import type { Company, Contact, Lead, LeadStatus, Message } from '../types';
import { jsonParse, nowIso } from '../util';

// ---------------------------------------------------------------- companies

const COMPANY_COLUMNS = [
  'name', 'domain', 'website', 'phone', 'address', 'city', 'country', 'category', 'industry', 'summary', 'socials',
  'source', 'source_ref', 'source_url', 'search_hint', 'status', 'attempts', 'next_attempt_at', 'error', 'page_text',
  'crawled_at', 'people_status', 'people_searched_at', 'email_pattern', 'accept_all',
] as const;

type CompanyPatch = Partial<Pick<Company, (typeof COMPANY_COLUMNS)[number]>>;

function buildUpdate(table: string, allowed: readonly string[], id: number, patch: Record<string, unknown>, touch = true) {
  const keys = Object.keys(patch).filter((k) => allowed.includes(k) && patch[k] !== undefined);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`);
  if (touch) sets.push('updated_at = ?');
  const values = keys.map((k) => patch[k] as Param);
  if (touch) values.push(nowIso());
  run(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, ...values, id);
}

export function getCompany(id: number): Company | undefined {
  return get<Company>('SELECT * FROM companies WHERE id = ?', id);
}

export function findCompanyByDomain(domain: string): Company | undefined {
  return get<Company>('SELECT * FROM companies WHERE domain = ?', domain);
}

export function findCompanyBySource(source: string, ref: string): Company | undefined {
  return get<Company>('SELECT * FROM companies WHERE source = ? AND source_ref = ?', source, ref);
}

export function findCompanyByName(name: string, city: string | null): Company | undefined {
  if (city) {
    const hit = get<Company>(
      'SELECT * FROM companies WHERE lower(name) = lower(?) AND lower(coalesce(city, \'\')) = lower(?) LIMIT 1',
      name,
      city,
    );
    if (hit) return hit;
  }
  return get<Company>('SELECT * FROM companies WHERE lower(name) = lower(?) AND city IS NULL LIMIT 1', name);
}

export function insertCompany(data: CompanyPatch & { name: string; source: string }): number {
  const keys = COMPANY_COLUMNS.filter((k) => data[k] !== undefined);
  const r = run(
    `INSERT INTO companies (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    ...keys.map((k) => data[k] as Param),
  );
  return r.lastInsertRowid;
}

export function updateCompany(id: number, patch: CompanyPatch): void {
  buildUpdate('companies', COMPANY_COLUMNS, id, patch);
}

export function companiesInStatus(status: Company['status'], limit: number, now = nowIso()): Company[] {
  return all<Company>(
    `SELECT * FROM companies
     WHERE status = ? AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
     ORDER BY attempts, id LIMIT ?`,
    status,
    now,
    limit,
  );
}

/** Moves contacts and leads from a duplicate company into the surviving record, then deletes the duplicate. */
export function mergeCompanies(keepId: number, dropId: number): void {
  if (keepId === dropId) return;
  run('UPDATE contacts SET company_id = ? WHERE company_id = ?', keepId, dropId);
  run(
    `UPDATE OR IGNORE leads SET company_id = ? WHERE company_id = ?`,
    keepId,
    dropId,
  );
  run('DELETE FROM companies WHERE id = ?', dropId);
}

// ---------------------------------------------------------------- contacts

const CONTACT_COLUMNS = [
  'company_id', 'name', 'title', 'email', 'email_type', 'email_source', 'email_status', 'email_evidence', 'phone',
  'linkedin_url', 'is_decision_maker', 'confidence', 'source', 'role', 'role_rank', 'name_key', 'x_url', 'socials',
  'phone_evidence', 'profile_evidence',
] as const;

type ContactPatch = Partial<Pick<Contact, (typeof CONTACT_COLUMNS)[number]>>;

export function getContact(id: number): Contact | undefined {
  return get<Contact>('SELECT * FROM contacts WHERE id = ?', id);
}

export function findContactByEmail(email: string): Contact | undefined {
  return get<Contact>('SELECT * FROM contacts WHERE email = ?', email.toLowerCase());
}

export function contactsForCompany(companyId: number): Contact[] {
  return all<Contact>('SELECT * FROM contacts WHERE company_id = ? ORDER BY role_rank DESC, (email IS NULL), confidence DESC, id', companyId);
}

export function insertContact(data: ContactPatch & { company_id: number }): number {
  const keys = CONTACT_COLUMNS.filter((k) => data[k] !== undefined);
  const r = run(
    `INSERT INTO contacts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    ...keys.map((k) => data[k] as Param),
  );
  return r.lastInsertRowid;
}

export function updateContact(id: number, patch: ContactPatch): void {
  buildUpdate('contacts', CONTACT_COLUMNS, id, patch);
}

/**
 * Inserts a person, or merges into the matching record: same email, else same name at the
 * company, else same LinkedIn profile. Fields already known are kept; a more senior title wins.
 * Returns the contact id.
 */
export function upsertContact(input: ContactPatch & { company_id: number }): number {
  const data: ContactPatch & { company_id: number } = { ...input };
  if (data.email) data.email = data.email.toLowerCase();
  if (data.name) data.name = data.name.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (data.name && data.name_key === undefined) data.name_key = nameKey(data.name);
  if (data.title && data.role === undefined) {
    const r = classifyRole(data.title);
    data.role = r.role;
    data.role_rank = r.rank;
  }

  const byEmail = data.email ? findContactByEmail(data.email) : undefined;
  const byName =
    !byEmail && data.name_key
      ? get<Contact>('SELECT * FROM contacts WHERE company_id = ? AND name_key = ? ORDER BY (email IS NULL) LIMIT 1', data.company_id, data.name_key)
      : undefined;
  const byProfile =
    !byEmail && !byName && data.linkedin_url
      ? get<Contact>('SELECT * FROM contacts WHERE company_id = ? AND linkedin_url = ? LIMIT 1', data.company_id, data.linkedin_url)
      : undefined;
  const existing = byEmail ?? byName ?? byProfile;
  if (!existing) return insertContact({ ...data, socials: data.socials ?? '{}' });

  const patch: ContactPatch = {};
  const missing = (v: unknown) => v === null || v === undefined || v === '';
  if (missing(existing.name) && data.name) {
    patch.name = data.name;
    patch.name_key = data.name_key;
  }
  if (data.title && ((data.role_rank ?? 0) > existing.role_rank || missing(existing.title))) {
    patch.title = data.title;
    patch.role = data.role;
    patch.role_rank = data.role_rank;
  }
  if (missing(existing.phone) && data.phone) {
    patch.phone = data.phone;
    patch.phone_evidence = data.phone_evidence;
  }
  if (missing(existing.linkedin_url) && data.linkedin_url) patch.linkedin_url = data.linkedin_url;
  if (missing(existing.x_url) && data.x_url) patch.x_url = data.x_url;
  if (missing(existing.profile_evidence) && data.profile_evidence) patch.profile_evidence = data.profile_evidence;
  if (data.socials && data.socials !== '{}') {
    patch.socials = JSON.stringify({ ...jsonParse<Record<string, string>>(data.socials, {}), ...jsonParse<Record<string, string>>(existing.socials, {}) });
  }
  if (data.is_decision_maker && !existing.is_decision_maker) patch.is_decision_maker = 1;
  if (data.email) {
    if (!existing.email) {
      // A person found earlier without an email (e.g. from LinkedIn) gets the address.
      patch.email = data.email;
      patch.email_type = data.email_type;
      patch.email_source = data.email_source;
      patch.email_status = data.email_status;
      patch.email_evidence = data.email_evidence;
      patch.confidence = data.confidence;
    } else if (
      !byEmail &&
      existing.email_status === 'guessed' &&
      data.email_status &&
      data.email_status !== 'guessed' &&
      data.email_status !== 'invalid'
    ) {
      // A confirmed address beats one guessed from the company's email format.
      patch.email = data.email;
      patch.email_type = data.email_type;
      patch.email_source = data.email_source;
      patch.email_status = data.email_status;
      patch.email_evidence = data.email_evidence;
      patch.confidence = data.confidence;
    } else if (existing.email === data.email && (data.confidence ?? 0) > existing.confidence) {
      patch.email_type = data.email_type ?? existing.email_type;
      patch.email_source = data.email_source;
      patch.email_status = data.email_status;
      patch.email_evidence = data.email_evidence;
      patch.confidence = data.confidence;
    }
  }
  updateContact(existing.id, patch);
  return existing.id;
}

export function companiesNeedingPeople(limit: number): Company[] {
  return all<Company>("SELECT * FROM companies WHERE people_status = 'pending' ORDER BY updated_at, id LIMIT ?", limit);
}

// ---------------------------------------------------------------- leads

const LEAD_COLUMNS = [
  'status', 'score', 'score_reason', 'ai_opener', 'primary_contact_id', 'campaign_id', 'next_step', 'next_send_at',
  'last_contacted_at', 'analyzed_at',
] as const;

type LeadPatch = Partial<Pick<Lead, (typeof LEAD_COLUMNS)[number]>>;

export function getLead(id: number): Lead | undefined {
  return get<Lead>('SELECT * FROM leads WHERE id = ?', id);
}

export function updateLead(id: number, patch: LeadPatch): void {
  buildUpdate('leads', LEAD_COLUMNS, id, patch);
}

export function insertLeadIfMissing(profileId: number, companyId: number): { id: number; created: boolean } {
  const r = run('INSERT OR IGNORE INTO leads (profile_id, company_id) VALUES (?, ?)', profileId, companyId);
  if (r.changes > 0) return { id: r.lastInsertRowid, created: true };
  const existing = get<{ id: number }>('SELECT id FROM leads WHERE profile_id = ? AND company_id = ?', profileId, companyId);
  return { id: existing!.id, created: false };
}

export function leadsForCompany(companyId: number): Lead[] {
  return all<Lead>('SELECT * FROM leads WHERE company_id = ?', companyId);
}

/** Leads whose company has been researched and that still need scoring. */
export function leadsReadyForAnalysis(limit: number): Lead[] {
  return all<Lead>(
    `SELECT l.* FROM leads l JOIN companies c ON c.id = l.company_id
     JOIN profiles p ON p.id = l.profile_id
     WHERE l.status = 'pending' AND c.status = 'ready' AND p.active = 1
     ORDER BY l.id LIMIT ?`,
    limit,
  );
}

export function dueOutbox(limit: number, now = nowIso()): Lead[] {
  return all<Lead>(
    `SELECT * FROM leads
     WHERE next_step IS NOT NULL AND next_send_at IS NOT NULL AND next_send_at <= ?
       AND status IN ('qualified', 'contacted')
     ORDER BY next_send_at, id LIMIT ?`,
    now,
    limit,
  );
}

export function stopSequence(leadId: number, status?: LeadStatus): void {
  updateLead(leadId, { next_step: null, next_send_at: null, ...(status ? { status } : {}) });
}

export interface LeadListRow {
  id: number;
  status: LeadStatus;
  score: number | null;
  created_at: string;
  last_contacted_at: string | null;
  next_send_at: string | null;
  next_step: number | null;
  profile_id: number;
  profile_name: string;
  company_id: number;
  company_name: string;
  website: string | null;
  city: string | null;
  company_phone: string | null;
  category: string | null;
  contact_name: string | null;
  contact_title: string | null;
  contact_role: string | null;
  people: number;
  email: string | null;
  email_status: string | null;
  contact_phone: string | null;
}

export interface LeadFilters {
  profileId?: number;
  status?: string;
  q?: string;
  minScore?: number;
  hasEmail?: boolean;
  /** Only leads where a person with this role was found. */
  role?: string;
  limit?: number;
  offset?: number;
}

function leadWhere(f: LeadFilters): { sql: string; params: Param[] } {
  const clauses: string[] = [];
  const params: Param[] = [];
  if (f.profileId) {
    clauses.push('l.profile_id = ?');
    params.push(f.profileId);
  }
  if (f.status) {
    if (f.status === 'ready') {
      clauses.push("l.status = 'qualified' AND ct.email IS NOT NULL AND l.next_step IS NULL");
    } else if (f.status === 'queued') {
      clauses.push('l.next_step IS NOT NULL');
    } else {
      clauses.push('l.status = ?');
      params.push(f.status);
    }
  }
  if (f.minScore) {
    clauses.push('coalesce(l.score, 0) >= ?');
    params.push(f.minScore);
  }
  if (f.hasEmail) clauses.push('ct.email IS NOT NULL');
  if (f.role) {
    clauses.push('EXISTS (SELECT 1 FROM contacts r WHERE r.company_id = l.company_id AND r.role = ?)');
    params.push(f.role);
  }
  if (f.q) {
    clauses.push('(c.name LIKE ? OR c.domain LIKE ? OR ct.email LIKE ? OR ct.name LIKE ? OR c.city LIKE ?)');
    const like = `%${f.q}%`;
    params.push(like, like, like, like, like);
  }
  return { sql: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

const LEAD_LIST_SELECT = `
  SELECT l.id, l.status, l.score, l.created_at, l.last_contacted_at, l.next_send_at, l.next_step,
         l.profile_id, p.name AS profile_name,
         c.id AS company_id, c.name AS company_name, c.website, c.city, c.phone AS company_phone, c.category,
         ct.name AS contact_name, ct.title AS contact_title, ct.role AS contact_role, ct.email, ct.email_status, ct.phone AS contact_phone,
         (SELECT COUNT(*) FROM contacts pc WHERE pc.company_id = c.id AND pc.name IS NOT NULL) AS people
  FROM leads l
  JOIN companies c ON c.id = l.company_id
  JOIN profiles p ON p.id = l.profile_id
  LEFT JOIN contacts ct ON ct.id = l.primary_contact_id`;

export function listLeads(f: LeadFilters): LeadListRow[] {
  const w = leadWhere(f);
  return all<LeadListRow>(
    `${LEAD_LIST_SELECT} ${w.sql} ORDER BY l.id DESC LIMIT ? OFFSET ?`,
    ...w.params,
    f.limit ?? 50,
    f.offset ?? 0,
  );
}

export function countLeads(f: LeadFilters): number {
  const w = leadWhere(f);
  const r = get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM leads l JOIN companies c ON c.id = l.company_id
     LEFT JOIN contacts ct ON ct.id = l.primary_contact_id ${w.sql}`,
    ...w.params,
  );
  return r?.n ?? 0;
}

// ---------------------------------------------------------------- messages

export function getMessage(leadId: number, stepOrder: number): Message | undefined {
  return get<Message>('SELECT * FROM messages WHERE lead_id = ? AND step_order = ?', leadId, stepOrder);
}

export function messagesForLead(leadId: number): Message[] {
  return all<Message>('SELECT * FROM messages WHERE lead_id = ? ORDER BY step_order', leadId);
}

export function countSentSince(sinceIso: string, campaignId?: number): number {
  const r = get<{ n: number }>(
    `SELECT COUNT(*) AS n FROM messages WHERE status = 'sent' AND sent_at >= ? AND (? IS NULL OR campaign_id = ?)`,
    sinceIso,
    campaignId ?? null,
    campaignId ?? null,
  );
  return r?.n ?? 0;
}

export function lastSentAt(): string | null {
  return get<{ t: string | null }>("SELECT MAX(sent_at) AS t FROM messages WHERE status = 'sent'")?.t ?? null;
}

export function sentMessageByRecipient(email: string): (Message & { lead_status: LeadStatus }) | undefined {
  return get<Message & { lead_status: LeadStatus }>(
    `SELECT m.*, l.status AS lead_status FROM messages m JOIN leads l ON l.id = m.lead_id
     WHERE m.to_email = ? AND m.status = 'sent' ORDER BY m.sent_at DESC LIMIT 1`,
    email.toLowerCase(),
  );
}

export function leadIdsForRecipient(email: string): number[] {
  return all<{ lead_id: number }>(
    "SELECT DISTINCT lead_id FROM messages WHERE to_email = ? AND status = 'sent'",
    email.toLowerCase(),
  ).map((r) => r.lead_id);
}

// ---------------------------------------------------------------- suppressions

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf('@') + 1).toLowerCase();
}

export function isSuppressed(email: string): boolean {
  const e = email.toLowerCase();
  const r = get<{ n: number }>('SELECT COUNT(*) AS n FROM suppressions WHERE value IN (?, ?)', e, '@' + emailDomain(e));
  return (r?.n ?? 0) > 0;
}

export function addSuppression(value: string, reason: string): void {
  const v = value.trim().toLowerCase();
  if (!v) return;
  run('INSERT OR IGNORE INTO suppressions (value, reason) VALUES (?, ?)', v, reason);
  // Stop any sequence that targets the suppressed address or domain.
  const target = v.startsWith('@') ? `%${v}` : v;
  const op = v.startsWith('@') ? 'LIKE' : '=';
  run(
    `UPDATE leads SET next_step = NULL, next_send_at = NULL, updated_at = ?
     WHERE next_step IS NOT NULL AND primary_contact_id IN (SELECT id FROM contacts WHERE email ${op} ?)`,
    nowIso(),
    target,
  );
}

export interface SuppressionRow {
  id: number;
  value: string;
  reason: string;
  created_at: string;
}

export function listSuppressions(limit = 500): SuppressionRow[] {
  return all<SuppressionRow>('SELECT * FROM suppressions ORDER BY id DESC LIMIT ?', limit);
}

export function removeSuppression(id: number): void {
  run('DELETE FROM suppressions WHERE id = ?', id);
}
