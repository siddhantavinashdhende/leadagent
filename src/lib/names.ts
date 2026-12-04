const HONORIFIC = /^(dr|mr|mrs|ms|miss|prof|er|adv|ca|cs|sir|shri|smt)\.?$/i;

/** Lower-case ASCII first/last name without honorifics, for email patterns. */
export function splitName(full: string): { first: string; last: string } | null {
  const parts = full
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z\s'-]/g, ' ')
    .split(/\s+/)
    .filter((p) => p && !HONORIFIC.test(p));
  if (!parts.length) return null;
  return {
    first: parts[0].toLowerCase().replace(/['-]/g, ''),
    last: (parts.length > 1 ? parts[parts.length - 1] : '').toLowerCase().replace(/['-]/g, ''),
  };
}

/** Display first name as written (keeps accents), skipping honorifics. */
export function displayFirstName(full: string | null | undefined): string {
  if (!full) return '';
  return full.trim().split(/\s+/).find((p) => !HONORIFIC.test(p)) ?? '';
}

export function displayLastName(full: string | null | undefined): string {
  if (!full) return '';
  const parts = full.trim().split(/\s+/).filter((p) => !HONORIFIC.test(p));
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

/** Stable key for matching the same person across sources ("Dr. Priya Kulkarni" == "priya kulkarni"). */
export function nameKey(full: string | null | undefined): string | null {
  if (!full) return null;
  const n = splitName(full);
  if (!n?.first) return null;
  return `${n.first} ${n.last}`.trim();
}
