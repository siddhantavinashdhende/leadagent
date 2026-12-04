import { escapeHtml } from '../util';

export const TEMPLATE_VARIABLES: { key: string; description: string }[] = [
  { key: 'first_name', description: 'Contact first name (use {{first_name|there}} for a fallback)' },
  { key: 'full_name', description: 'Contact full name' },
  { key: 'title', description: 'Contact job title' },
  { key: 'company', description: 'Company name' },
  { key: 'city', description: 'Company city' },
  { key: 'category', description: 'Business category' },
  { key: 'website', description: 'Company website' },
  { key: 'personalized_opener', description: 'AI-written first line based on their website (empty without AI)' },
  { key: 'deck_link', description: 'Link to your pitch deck' },
  { key: 'calendar_link', description: 'Your booking link (Calendly, Cal.com, Google Calendar…)' },
  { key: 'sender_name', description: 'Your name' },
  { key: 'sender_title', description: 'Your title' },
  { key: 'sender_company', description: 'Your company' },
  { key: 'sender_website', description: 'Your website' },
];

const KNOWN = new Set([...TEMPLATE_VARIABLES.map((v) => v.key), 'last_name', 'sender_email', 'unsubscribe_link']);
const VAR_RE = /\{\{\s*([a-zA-Z_]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g;

export function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(VAR_RE, (_m, key: string, fallback: string | undefined) => {
    const value = vars[key.toLowerCase()];
    return value && value.trim() ? value.trim() : (fallback ?? '');
  });
}

export function unknownVariables(template: string): string[] {
  const out = new Set<string>();
  for (const m of template.matchAll(VAR_RE)) if (!KNOWN.has(m[1].toLowerCase())) out.add(m[1]);
  return [...out];
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const URL_RE = /\bhttps?:\/\/[^\s<>"')]+/g;

export function textToHtml(text: string): string {
  const paragraphs = text.split(/\n{2,}/).map((para) => {
    const escaped = escapeHtml(para).replace(URL_RE, (url) => {
      const clean = url.replace(/[.,;:!?]+$/, '');
      const tail = url.slice(clean.length);
      return `<a href="${clean}">${clean}</a>${tail}`;
    });
    return `<p style="margin:0 0 14px 0">${escaped.replace(/\n/g, '<br>')}</p>`;
  });
  return paragraphs.join('\n');
}

export interface ComposeInput {
  subjectTemplate: string;
  bodyTemplate: string;
  vars: Record<string, string>;
  footerText: string;
  postalLine: string;
  unsubscribeUrl: string | null;
  unsubscribeMailto: string;
}

export interface ComposedEmail {
  subject: string;
  text: string;
  html: string;
}

export function composeEmail(input: ComposeInput): ComposedEmail {
  const subject = tidy(renderTemplate(input.subjectTemplate, input.vars)).replace(/\s*\n\s*/g, ' ');
  const body = tidy(renderTemplate(input.bodyTemplate, input.vars));
  const optOut = input.unsubscribeUrl
    ? `Unsubscribe: ${input.unsubscribeUrl}`
    : `To opt out, reply with "unsubscribe".`;
  const footerLines = [input.footerText.trim(), optOut, input.postalLine.trim()].filter(Boolean);
  const text = `${body}\n\n--\n${footerLines.join('\n')}`;
  const footerHtml = footerLines
    .map((line) =>
      line === optOut && input.unsubscribeUrl
        ? `<a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a>`
        : escapeHtml(line),
    )
    .join('<br>');
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111827">
${textToHtml(body)}
<p style="margin:28px 0 0 0;font-size:12px;line-height:1.5;color:#6b7280">${footerHtml}</p>
</body></html>`;
  return { subject, text, html };
}
