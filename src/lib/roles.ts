// Classifies job titles into the roles people ask for (founder, CEO, CFO, CTO, managers…).
// Pure module: safe to import from both the agent and client components.

export const ROLE_KEYS = ['founder', 'owner', 'ceo', 'president', 'cfo', 'cto', 'coo', 'cmo', 'clevel', 'director', 'partner', 'manager'] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  founder: 'Founder',
  owner: 'Owner',
  ceo: 'CEO / MD',
  president: 'President / Chair',
  cfo: 'CFO',
  cto: 'CTO',
  coo: 'COO',
  cmo: 'CMO',
  clevel: 'C-level',
  director: 'Director / Head',
  partner: 'Partner',
  manager: 'Manager',
};

/** Roles a user can ask the agent to find, with the words used to search for them. */
export const ROLE_OPTIONS: { key: RoleKey; label: string; terms: string[] }[] = [
  { key: 'founder', label: 'Founders and co-founders', terms: ['Founder', 'Co-Founder'] },
  { key: 'owner', label: 'Owners and proprietors', terms: ['Owner', 'Proprietor'] },
  { key: 'ceo', label: 'CEO or managing director', terms: ['CEO', 'Managing Director'] },
  { key: 'president', label: 'President or chairperson', terms: ['President', 'Chairman'] },
  { key: 'cfo', label: 'CFO or head of finance', terms: ['CFO', 'Finance Director'] },
  { key: 'cto', label: 'CTO or head of technology', terms: ['CTO', 'Head of Engineering'] },
  { key: 'coo', label: 'COO or head of operations', terms: ['COO', 'Head of Operations'] },
  { key: 'cmo', label: 'CMO or head of marketing', terms: ['CMO', 'Head of Marketing'] },
  { key: 'clevel', label: 'Other C-level (CRO, CPO, CIO…)', terms: ['Chief'] },
  { key: 'director', label: 'Directors, VPs and department heads', terms: ['Director', 'Vice President'] },
  { key: 'partner', label: 'Partners (law, accounting, consulting firms)', terms: ['Partner'] },
  { key: 'manager', label: 'Managers', terms: ['Manager'] },
];

export const DEFAULT_TARGET_ROLES: RoleKey[] = ['founder', 'owner', 'ceo'];

const RULES: { role: RoleKey; rank: number; re: RegExp }[] = [
  { role: 'founder', rank: 100, re: /\b(co[\s-]?)?founder\b|\bfounding (partner|director)\b/i },
  { role: 'owner', rank: 98, re: /\bowner\b|\bproprietor\b/i },
  { role: 'ceo', rank: 96, re: /\bceo\b|\bchief executive\b|\bmanaging director\b|\bmanaging partner\b/i },
  { role: 'cfo', rank: 88, re: /\bcfo\b|\bchief financ(e|ial)\b|\bfinance director\b|\bdirector,? (of )?finance\b|\bhead of finance\b|\bvp,? (of )?finance\b|\bfinancial controller\b/i },
  { role: 'cto', rank: 88, re: /\bcto\b|\bchief (technology|technical|information)\b|\bhead of (engineering|technology|tech|it)\b|\bvp,? (of )?engineering\b|\btechnical director\b|\bdirector,? (of )?(engineering|technology)\b|\bcio\b/i },
  { role: 'coo', rank: 88, re: /\bcoo\b|\bchief operat(ing|ions)\b|\bhead of operations\b|\boperations director\b|\bdirector,? (of )?operations\b/i },
  { role: 'cmo', rank: 86, re: /\bcmo\b|\bchief marketing\b|\bhead of marketing\b|\bmarketing director\b|\bdirector,? (of )?marketing\b/i },
  { role: 'clevel', rank: 85, re: /\bchief [a-z]+ officer\b|\bc[a-z]o\b(?!-)/i },
  { role: 'director', rank: 72, re: /\bvice president\b|\bvp\b|\bdirector\b|\bhead of\b|\bdepartment head\b|\bhod\b/i },
  { role: 'president', rank: 92, re: /\bpresident\b|\bchair(man|woman|person)?\b/i },
  { role: 'partner', rank: 72, re: /\bpartner\b/i },
  { role: 'manager', rank: 55, re: /\bmanager\b|\bsupervisor\b|\bteam lead\b|\bin[- ]charge\b|\bgeneral manager\b/i },
];

/** Every role that a title mentions, e.g. "Co-Founder & CTO" -> founder, cto. */
export function rolesInTitle(title: string | null | undefined): RoleKey[] {
  if (!title) return [];
  const t = title.replace(/&amp;/g, '&');
  const out: RoleKey[] = [];
  for (const rule of RULES) {
    // "Vice President" is a director-level role, and "Managing Director" is the CEO role.
    let text = t;
    if (rule.role === 'president') text = text.replace(/vice[\s-]+president/gi, ' ');
    if (rule.role === 'director') text = text.replace(/(managing|founding)\s+director/gi, ' ');
    if (rule.re.test(text) && !out.includes(rule.role)) out.push(rule.role);
  }
  // A generic C-level match is redundant when a specific one was found.
  if (out.includes('clevel') && out.some((r) => ['ceo', 'cfo', 'cto', 'coo', 'cmo'].includes(r))) out.splice(out.indexOf('clevel'), 1);
  return out;
}

const RANK: Record<RoleKey, number> = Object.fromEntries(RULES.map((r) => [r.role, r.rank])) as Record<RoleKey, number>;

/** The most senior role in a title, with a rank used to order people (0 when unknown). */
export function classifyRole(title: string | null | undefined): { role: RoleKey | null; rank: number } {
  let best: RoleKey | null = null;
  for (const r of rolesInTitle(title)) if (!best || RANK[r] > RANK[best]) best = r;
  return { role: best, rank: best ? RANK[best] : title ? 10 : 0 };
}

export function roleLabel(role: string | null | undefined): string | null {
  return role && role in ROLE_LABELS ? ROLE_LABELS[role as RoleKey] : null;
}

/** Search words for the selected roles plus any custom titles: one word per role first, then extras. */
export function roleSearchTerms(roles: string[], customTitles: string[] = [], max = 8): string[] {
  const terms: string[] = [];
  const add = (t: string | undefined) => {
    if (t && !terms.some((x) => x.toLowerCase() === t.toLowerCase())) terms.push(t);
  };
  const options = roles.map((r) => ROLE_OPTIONS.find((o) => o.key === r)?.terms ?? []);
  for (const o of options) add(o[0]);
  for (const t of customTitles) add(t);
  for (const o of options) for (const t of o.slice(1)) add(t);
  return terms.slice(0, max);
}

/** "Founders" -> "founder", "CFOs" -> "cfo". */
function singular(word: string): string {
  const w = word.toLowerCase();
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
}

const C_SUITE = /^(cxo|c-?suite|c suite|c-?level|c level|chief|chief officer)$/;
const C_SUITE_ROLES: RoleKey[] = ['ceo', 'cfo', 'cto', 'coo', 'cmo', 'clevel'];
const ALIASES: Record<string, RoleKey> = {
  md: 'ceo',
  'managing director': 'ceo',
  'chief executive': 'ceo',
  chairperson: 'president',
  chairwoman: 'president',
  chairman: 'president',
  vp: 'director',
  'vice president': 'director',
  head: 'director',
  'co founder': 'founder',
  cofounder: 'founder',
  'co-founder': 'founder',
  proprietor: 'owner',
};

/**
 * Splits free-text titles into known roles and the rest, e.g.
 * ["Founders", "CFO", "CXO", "Practice Manager"] -> roles founder, cfo, C-suite…; rest ["Practice Manager"].
 */
export function titlesToRoles(titles: string[]): { roles: RoleKey[]; rest: string[] } {
  const roles: RoleKey[] = [];
  const rest: string[] = [];
  const add = (r: RoleKey) => {
    if (!roles.includes(r)) roles.push(r);
  };
  for (const raw of titles) {
    const norm = raw.trim().replace(/\s+/g, ' ').split(' ').map(singular).join(' ');
    if (!norm) continue;
    if (C_SUITE.test(norm)) {
      C_SUITE_ROLES.forEach(add);
      continue;
    }
    const option = ROLE_OPTIONS.find((o) => o.key === norm || o.terms.some((t) => t.toLowerCase() === norm) || ROLE_LABELS[o.key].toLowerCase() === norm);
    if (option) add(option.key);
    else if (ALIASES[norm]) add(ALIASES[norm]);
    else rest.push(raw.trim());
  }
  return { roles, rest };
}

/** Whether a title contains every word of one of the targets ("Founders" matches "Founder & CEO"). */
export function titleMatches(title: string | null | undefined, targets: string[]): boolean {
  if (!title) return false;
  const t = title.toLowerCase();
  return targets.some((target) => {
    const words = target.toLowerCase().split(/\s+/).filter((w) => w.length > 1).map(singular);
    return words.length > 0 && words.every((w) => t.includes(w));
  });
}

/** Whether a person is one of the people this ideal client wants to reach. */
export function isTargetPerson(
  person: { title: string | null; role: string | null },
  profile: { target_roles: string[]; job_titles: string[] },
): boolean {
  const roles = rolesInTitle(person.title);
  if (person.role) roles.push(person.role as RoleKey);
  // Custom titles that are really roles ("CXO", "Managers") count as those roles.
  const fromTitles = titlesToRoles(profile.job_titles);
  const wanted = [...profile.target_roles, ...fromTitles.roles];
  return roles.some((r) => wanted.includes(r)) || titleMatches(person.title, fromTitles.rest);
}
