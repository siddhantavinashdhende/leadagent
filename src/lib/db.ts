import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './env';
import { nameKey } from './names';
import { classifyRole, ROLE_KEYS, titlesToRoles } from './roles';

// One SQLite file shared by the web app and the background agent (WAL mode
// allows one writer and many readers across both processes).

const ISO_NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

type Migration = string | ((conn: DatabaseSync) => void);

const MIGRATIONS: Migration[] = [
  /* 1: initial schema */ `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE campaigns (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    auto_send INTEGER NOT NULL DEFAULT 1,
    daily_limit INTEGER NOT NULL DEFAULT 30,
    min_score INTEGER NOT NULL DEFAULT 60,
    allow_role_emails INTEGER NOT NULL DEFAULT 1,
    allow_guessed_emails INTEGER NOT NULL DEFAULT 0,
    deck_url TEXT NOT NULL DEFAULT '',
    deck_file TEXT,
    deck_file_name TEXT,
    deck_public_id TEXT,
    attach_deck INTEGER NOT NULL DEFAULT 0,
    calendar_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    updated_at TEXT NOT NULL DEFAULT ${ISO_NOW}
  );

  CREATE TABLE campaign_steps (
    id INTEGER PRIMARY KEY,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    step_order INTEGER NOT NULL,
    delay_days INTEGER NOT NULL DEFAULT 0,
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    UNIQUE (campaign_id, step_order)
  );

  CREATE TABLE profiles (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    categories TEXT NOT NULL DEFAULT '[]',
    locations TEXT NOT NULL DEFAULT '[]',
    keywords TEXT NOT NULL DEFAULT '[]',
    exclude_keywords TEXT NOT NULL DEFAULT '[]',
    job_titles TEXT NOT NULL DEFAULT '[]',
    company_size TEXT NOT NULL DEFAULT '',
    sources TEXT NOT NULL DEFAULT '{}',
    min_score INTEGER NOT NULL DEFAULT 60,
    run_interval_minutes INTEGER NOT NULL DEFAULT 360,
    max_new_leads_per_run INTEGER NOT NULL DEFAULT 40,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1,
    plan TEXT,
    plan_source TEXT,
    next_run_at TEXT,
    last_run_at TEXT,
    last_run_summary TEXT,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    updated_at TEXT NOT NULL DEFAULT ${ISO_NOW}
  );

  CREATE TABLE companies (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT UNIQUE,
    website TEXT,
    phone TEXT,
    address TEXT,
    city TEXT,
    country TEXT,
    category TEXT,
    industry TEXT,
    summary TEXT,
    socials TEXT NOT NULL DEFAULT '{}',
    source TEXT NOT NULL,
    source_ref TEXT,
    source_url TEXT,
    search_hint TEXT,
    status TEXT NOT NULL DEFAULT 'crawl',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    error TEXT,
    page_text TEXT,
    crawled_at TEXT,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    updated_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    UNIQUE (source, source_ref)
  );
  CREATE INDEX companies_status ON companies(status, next_attempt_at);
  CREATE INDEX companies_name ON companies(lower(name));

  CREATE TABLE contacts (
    id INTEGER PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT,
    title TEXT,
    email TEXT,
    email_type TEXT,
    email_source TEXT,
    email_status TEXT,
    email_evidence TEXT,
    phone TEXT,
    linkedin_url TEXT,
    is_decision_maker INTEGER NOT NULL DEFAULT 0,
    confidence INTEGER NOT NULL DEFAULT 0,
    source TEXT,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    updated_at TEXT NOT NULL DEFAULT ${ISO_NOW}
  );
  CREATE UNIQUE INDEX contacts_email ON contacts(email) WHERE email IS NOT NULL;
  CREATE INDEX contacts_company ON contacts(company_id);

  CREATE TABLE leads (
    id INTEGER PRIMARY KEY,
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    score INTEGER,
    score_reason TEXT,
    ai_opener TEXT,
    primary_contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
    next_step INTEGER,
    next_send_at TEXT,
    last_contacted_at TEXT,
    analyzed_at TEXT,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    updated_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    UNIQUE (profile_id, company_id)
  );
  CREATE INDEX leads_status ON leads(status);
  CREATE INDEX leads_outbox ON leads(next_send_at) WHERE next_step IS NOT NULL;

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL,
    step_order INTEGER NOT NULL,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    smtp_message_id TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    UNIQUE (lead_id, step_order)
  );
  CREATE INDEX messages_sent ON messages(status, sent_at);
  CREATE INDEX messages_to ON messages(to_email);

  CREATE TABLE suppressions (
    id INTEGER PRIMARY KEY,
    value TEXT NOT NULL UNIQUE,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW}
  );

  CREATE TABLE search_runs (
    id INTEGER PRIMARY KEY,
    profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    query TEXT NOT NULL,
    page INTEGER NOT NULL DEFAULT 1,
    exhausted INTEGER NOT NULL DEFAULT 0,
    runs INTEGER NOT NULL DEFAULT 0,
    last_found INTEGER NOT NULL DEFAULT 0,
    last_run_at TEXT,
    UNIQUE (profile_id, source, query)
  );

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW},
    level TEXT NOT NULL DEFAULT 'info',
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    profile_id INTEGER,
    lead_id INTEGER
  );
  CREATE INDEX activity_created ON activity(created_at);

  CREATE TABLE geocache (
    query TEXT PRIMARY KEY,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT ${ISO_NOW}
  );
  `,
  /* 2: people (roles, social profiles, phones) and per-company people search */ (conn) => {
    conn.exec(`
      ALTER TABLE contacts ADD COLUMN role TEXT;
      ALTER TABLE contacts ADD COLUMN role_rank INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE contacts ADD COLUMN name_key TEXT;
      ALTER TABLE contacts ADD COLUMN x_url TEXT;
      ALTER TABLE contacts ADD COLUMN socials TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE contacts ADD COLUMN phone_evidence TEXT;
      ALTER TABLE contacts ADD COLUMN profile_evidence TEXT;
      CREATE INDEX contacts_name_key ON contacts(company_id, name_key);
      ALTER TABLE companies ADD COLUMN people_status TEXT;
      ALTER TABLE companies ADD COLUMN people_searched_at TEXT;
      ALTER TABLE companies ADD COLUMN email_pattern TEXT;
      ALTER TABLE companies ADD COLUMN accept_all INTEGER;
      CREATE INDEX companies_people ON companies(people_status);
      ALTER TABLE profiles ADD COLUMN target_roles TEXT NOT NULL DEFAULT '["founder","owner","ceo"]';
    `);
    const rows = conn.prepare('SELECT id, name, title FROM contacts').all() as { id: number; name: string | null; title: string | null }[];
    const update = conn.prepare('UPDATE contacts SET role = ?, role_rank = ?, name_key = ? WHERE id = ?');
    for (const r of rows) {
      const { role, rank } = classifyRole(r.title);
      update.run(role, rank, nameKey(r.name), r.id);
    }
  },
  /* 3: custom titles that name a role ("Founders", "CFO", "CXO") become role choices */ (conn) => promoteRoleTitles(conn),
];

/** Moves free-text titles that name a role onto the profile's role list. */
export function promoteRoleTitles(conn: DatabaseSync): void {
  const rows = conn.prepare('SELECT id, job_titles, target_roles FROM profiles').all() as { id: number; job_titles: string; target_roles: string }[];
  const update = conn.prepare('UPDATE profiles SET job_titles = ?, target_roles = ? WHERE id = ?');
  for (const r of rows) {
    let titles: string[];
    let roles: string[];
    try {
      titles = JSON.parse(r.job_titles);
      roles = JSON.parse(r.target_roles);
    } catch {
      continue;
    }
    const mapped = titlesToRoles(titles);
    if (!mapped.roles.length) continue;
    const merged = ROLE_KEYS.filter((k) => roles.includes(k) || mapped.roles.includes(k));
    update.run(JSON.stringify(mapped.rest), JSON.stringify(merged), r.id);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __leadAgentDb: DatabaseSync | undefined;
}

function migrate(conn: DatabaseSync) {
  conn.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = conn.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined;
  const current = row?.v ?? 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    conn.exec('BEGIN IMMEDIATE');
    try {
      const m = MIGRATIONS[i];
      if (typeof m === 'function') m(conn);
      else conn.exec(m);
      conn.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(i + 1, new Date().toISOString());
      conn.exec('COMMIT');
    } catch (err) {
      conn.exec('ROLLBACK');
      // Another process may have applied the same migration concurrently.
      const again = conn.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null } | undefined;
      if ((again?.v ?? 0) > i) continue;
      throw err;
    }
  }
}

export function db(): DatabaseSync {
  if (!globalThis.__leadAgentDb) {
    const file = path.resolve(config.databasePath());
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const conn = new DatabaseSync(file);
    conn.exec('PRAGMA busy_timeout = 10000');
    conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = NORMAL');
    conn.exec('PRAGMA foreign_keys = ON');
    migrate(conn);
    globalThis.__leadAgentDb = conn;
  }
  return globalThis.__leadAgentDb;
}

export type Param = SQLInputValue | boolean | undefined;

const statementCache = new Map<string, StatementSync>();

function stmt(sql: string): StatementSync {
  let s = statementCache.get(sql);
  if (!s) {
    s = db().prepare(sql);
    statementCache.set(sql, s);
  }
  return s;
}

function clean(params: Param[]): SQLInputValue[] {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
}

export function all<T>(sql: string, ...params: Param[]): T[] {
  return stmt(sql).all(...clean(params)) as T[];
}

export function get<T>(sql: string, ...params: Param[]): T | undefined {
  return stmt(sql).get(...clean(params)) as T | undefined;
}

export function run(sql: string, ...params: Param[]): { changes: number; lastInsertRowid: number } {
  const r = stmt(sql).run(...clean(params));
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

let txDepth = 0;

/** Runs fn inside a write transaction. Nested calls join the outer transaction. */
export function transaction<T>(fn: () => T): T {
  if (txDepth > 0) return fn();
  const conn = db();
  conn.exec('BEGIN IMMEDIATE');
  txDepth++;
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    conn.exec('ROLLBACK');
    throw err;
  } finally {
    txDepth--;
  }
}
