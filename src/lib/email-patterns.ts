import { splitName } from './names';

// Company email formats as templates, e.g. "{first}.{last}" (the same notation Hunter.io uses).

export const PATTERN_TEMPLATES = [
  '{first}.{last}',
  '{first}',
  '{f}{last}',
  '{first}{last}',
  '{first}_{last}',
  '{f}.{last}',
  '{first}{l}',
  '{first}-{last}',
  '{first}.{l}',
  '{last}.{first}',
  '{last}{f}',
  '{last}',
  '{last}{first}',
  '{f}{l}',
] as const;

export function renderPattern(template: string, fullName: string, domain: string): string | null {
  const n = splitName(fullName);
  if (!n?.first) return null;
  if (/\{(last|l)\}/.test(template) && !n.last) return null;
  if (!/^[{}a-z._-]+$/i.test(template) || !/\{(first|f|last|l)\}/.test(template)) return null;
  const local = template
    .replace(/\{first\}/g, n.first)
    .replace(/\{last\}/g, n.last)
    .replace(/\{f\}/g, n.first[0] ?? '')
    .replace(/\{l\}/g, n.last[0] ?? '');
  if (!local || local.length > 64) return null;
  return `${local}@${domain}`;
}

/** Learns the format from named people whose addresses were published. Returns a template or null. */
export function detectPattern(pairs: { name: string; email: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const { name, email } of pairs) {
    const [local, domain] = email.toLowerCase().split('@');
    if (!local || !domain) continue;
    for (const template of PATTERN_TEMPLATES) {
      if (renderPattern(template, name, domain)?.split('@')[0] === local) {
        counts.set(template, (counts.get(template) ?? 0) + 1);
        break; // first (most common) matching template wins for this pair
      }
    }
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [k, v] of counts) {
    if (v > bestCount) {
      best = k;
      bestCount = v;
    }
  }
  return best;
}
