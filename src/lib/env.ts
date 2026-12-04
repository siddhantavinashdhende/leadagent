// Central, lazily-evaluated access to environment configuration.
// Values are read on every call so the background agent can load .env files first.

function str(name: string, fallback = ''): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v.trim();
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name]?.trim().toLowerCase();
  if (!v) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v);
}

function int(name: string, fallback: number): number {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) ? v : fallback;
}

export type SearchProvider = 'searxng' | 'brave' | 'serper';

export const config = {
  appUrl: () => str('APP_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  adminPassword: () => str('ADMIN_PASSWORD'),
  authSecret: () => str('AUTH_SECRET'),
  databasePath: () => str('DATABASE_PATH', './data/app.db'),
  uploadDir: () => str('UPLOAD_DIR', './data/uploads'),

  // AI (optional). The Anthropic SDK reads ANTHROPIC_API_KEY itself.
  aiEnabled: () =>
    bool('AI_ENABLED', Boolean(str('ANTHROPIC_API_KEY') || str('ANTHROPIC_AUTH_TOKEN'))),
  aiModel: () => str('ANTHROPIC_MODEL', 'claude-opus-5-5'),

  // Web search providers
  searxngUrl: () => str('SEARXNG_URL').replace(/\/+$/, ''),
  braveApiKey: () => str('BRAVE_API_KEY'),
  serperApiKey: () => str('SERPER_API_KEY'),
  searchProvider: (): SearchProvider | null => {
    const explicit = str('SEARCH_PROVIDER').toLowerCase();
    if (explicit === 'searxng' && str('SEARXNG_URL')) return 'searxng';
    if (explicit === 'brave' && str('BRAVE_API_KEY')) return 'brave';
    if (explicit === 'serper' && str('SERPER_API_KEY')) return 'serper';
    if (str('SEARXNG_URL')) return 'searxng';
    if (str('BRAVE_API_KEY')) return 'brave';
    if (str('SERPER_API_KEY')) return 'serper';
    return null;
  },
  searchQueriesPerRun: () => int('SEARCH_QUERIES_PER_RUN', 8),

  // Email finder (optional): finds named people, roles, emails, phones and social profiles per company domain.
  hunterApiKey: () => str('HUNTER_API_KEY'),
  hunterApiUrl: () => str('HUNTER_API_URL', 'https://api.hunter.io/v2').replace(/\/+$/, ''),
  hunterDailyLimit: () => int('HUNTER_DAILY_LIMIT', 25),

  // Maps / directories
  googlePlacesApiKey: () => str('GOOGLE_PLACES_API_KEY'),
  overpassUrl: () => str('OVERPASS_URL', 'https://overpass-api.de/api/interpreter'),
  nominatimUrl: () => str('NOMINATIM_URL', 'https://nominatim.openstreetmap.org').replace(/\/+$/, ''),

  // Outgoing mail
  smtp: () => ({
    host: str('SMTP_HOST'),
    port: int('SMTP_PORT', 587),
    secure: bool('SMTP_SECURE', int('SMTP_PORT', 587) === 465),
    user: str('SMTP_USER'),
    pass: str('SMTP_PASS'),
  }),
  smtpConfigured: () => Boolean(str('SMTP_HOST')),

  // Reply / bounce detection
  imap: () => ({
    host: str('IMAP_HOST'),
    port: int('IMAP_PORT', 993),
    secure: bool('IMAP_SECURE', true),
    user: str('IMAP_USER', str('SMTP_USER')),
    pass: str('IMAP_PASS', str('SMTP_PASS')),
    mailbox: str('IMAP_MAILBOX', 'INBOX'),
  }),
  imapConfigured: () => Boolean(str('IMAP_HOST')),

  // Safety switches (testing only)
  emailMxCheck: () => bool('EMAIL_MX_CHECK', true),
  allowPrivateNetwork: () => bool('ALLOW_PRIVATE_NETWORK', false),
  agentTickMs: () => int('AGENT_TICK_MS', 5000),
};

export function integrationStatus() {
  return {
    ai: config.aiEnabled(),
    aiModel: config.aiModel(),
    search: config.searchProvider(),
    googlePlaces: Boolean(config.googlePlacesApiKey()),
    hunter: Boolean(config.hunterApiKey()),
    osm: true,
    smtp: config.smtpConfigured(),
    imap: config.imapConfigured(),
    publicUrl: !/localhost|127\.0\.0\.1/.test(config.appUrl()),
  };
}
