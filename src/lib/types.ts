export type SourceKey = 'osm' | 'google_places' | 'web_search' | 'linkedin' | 'x';

export type ProfileSources = Record<SourceKey, boolean>;

export const SOURCE_LABELS: Record<SourceKey, string> = {
  osm: 'OpenStreetMap places (free)',
  google_places: 'Google Maps (Places API)',
  web_search: 'Web search + company websites',
  linkedin: 'LinkedIn via public search results',
  x: 'X (Twitter) via public search results',
};

export interface OsmTag {
  key: string;
  value: string;
}

export interface SearchPlan {
  summary: string;
  web_queries: string[];
  linkedin_queries: string[];
  x_queries: string[];
  places_queries: string[];
  osm_tags: OsmTag[];
  positive_keywords: string[];
  negative_keywords: string[];
  target_titles: string[];
}

export interface Profile {
  id: number;
  name: string;
  description: string;
  categories: string[];
  locations: string[];
  keywords: string[];
  exclude_keywords: string[];
  job_titles: string[];
  company_size: string;
  sources: ProfileSources;
  min_score: number;
  run_interval_minutes: number;
  max_new_leads_per_run: number;
  campaign_id: number | null;
  active: boolean;
  /** Roles of the people to find and email, e.g. founder, cfo, cto. */
  target_roles: string[];
  plan: SearchPlan | null;
  plan_source: 'ai' | 'rules' | null;
  next_run_at: string | null;
  last_run_at: string | null;
  last_run_summary: string | null;
  created_at: string;
  updated_at: string;
}

export type ProfileInput = Pick<
  Profile,
  | 'name'
  | 'description'
  | 'categories'
  | 'locations'
  | 'keywords'
  | 'exclude_keywords'
  | 'job_titles'
  | 'company_size'
  | 'sources'
  | 'min_score'
  | 'run_interval_minutes'
  | 'max_new_leads_per_run'
  | 'campaign_id'
  | 'active'
  | 'target_roles'
>;

export interface Campaign {
  id: number;
  name: string;
  active: boolean;
  auto_send: boolean;
  daily_limit: number;
  min_score: number;
  allow_role_emails: boolean;
  allow_guessed_emails: boolean;
  deck_url: string;
  deck_file: string | null;
  deck_file_name: string | null;
  deck_public_id: string | null;
  attach_deck: boolean;
  calendar_url: string;
  created_at: string;
  updated_at: string;
}

export type CampaignInput = Pick<
  Campaign,
  | 'name'
  | 'active'
  | 'auto_send'
  | 'daily_limit'
  | 'min_score'
  | 'allow_role_emails'
  | 'allow_guessed_emails'
  | 'deck_url'
  | 'attach_deck'
  | 'calendar_url'
>;

export interface CampaignStep {
  id: number;
  campaign_id: number;
  step_order: number;
  delay_days: number;
  subject: string;
  body: string;
}

export type StepInput = Pick<CampaignStep, 'delay_days' | 'subject' | 'body'>;

export type CompanyStatus = 'resolve' | 'crawl' | 'ready';

export interface Socials {
  linkedin?: string;
  x?: string;
  facebook?: string;
  instagram?: string;
  youtube?: string;
}

export interface Company {
  id: number;
  name: string;
  domain: string | null;
  website: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  country: string | null;
  category: string | null;
  industry: string | null;
  summary: string | null;
  socials: string;
  source: string;
  source_ref: string | null;
  source_url: string | null;
  search_hint: string | null;
  status: CompanyStatus;
  attempts: number;
  next_attempt_at: string | null;
  error: string | null;
  page_text: string | null;
  crawled_at: string | null;
  people_status: 'pending' | 'done' | null;
  people_searched_at: string | null;
  email_pattern: string | null;
  accept_all: number | null;
  created_at: string;
  updated_at: string;
}

export type EmailStatus = 'verified' | 'valid' | 'guessed' | 'risky' | 'invalid';
export type EmailSource = 'published' | 'directory' | 'inferred';

export interface Contact {
  id: number;
  company_id: number;
  name: string | null;
  title: string | null;
  email: string | null;
  email_type: 'personal' | 'role' | null;
  email_source: EmailSource | null;
  email_status: EmailStatus | null;
  email_evidence: string | null;
  phone: string | null;
  linkedin_url: string | null;
  x_url: string | null;
  /** JSON object of other public profiles: instagram, facebook, github, youtube, website. */
  socials: string;
  phone_evidence: string | null;
  profile_evidence: string | null;
  role: string | null;
  role_rank: number;
  name_key: string | null;
  is_decision_maker: number;
  confidence: number;
  source: string | null;
  created_at: string;
  updated_at: string;
}

export const LEAD_STATUSES = [
  'pending',
  'qualified',
  'disqualified',
  'contacted',
  'replied',
  'bounced',
  'unsubscribed',
  'do_not_contact',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface Lead {
  id: number;
  profile_id: number;
  company_id: number;
  status: LeadStatus;
  score: number | null;
  score_reason: string | null;
  ai_opener: string | null;
  primary_contact_id: number | null;
  campaign_id: number | null;
  next_step: number | null;
  next_send_at: string | null;
  last_contacted_at: string | null;
  analyzed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  lead_id: number;
  campaign_id: number | null;
  step_order: number;
  to_email: string;
  subject: string;
  body: string;
  status: 'sending' | 'sent' | 'failed';
  attempts: number;
  error: string | null;
  smtp_message_id: string | null;
  sent_at: string | null;
  created_at: string;
}

/** A business found by a discovery source, before it is stored. */
export interface Candidate {
  name: string;
  website?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  category?: string | null;
  source: SourceKey;
  sourceRef?: string | null;
  sourceUrl?: string | null;
  /** Extra text used when we still need to find the company's website. */
  searchHint?: string | null;
  socials?: Socials;
  person?: { name: string; title?: string | null; linkedinUrl?: string | null } | null;
}

/** A person found for a company, from its website, a search result or an email-finder service. */
export interface PersonInput {
  name?: string | null;
  title?: string | null;
  email?: string | null;
  emailEvidence?: string | null;
  phone?: string | null;
  phoneEvidence?: string | null;
  linkedin?: string | null;
  x?: string | null;
  socials?: Record<string, string>;
  evidence?: string | null;
  source: string;
}
