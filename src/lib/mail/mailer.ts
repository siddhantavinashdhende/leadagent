import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../env';

let transporter: Transporter | null = null;
let transporterKey = '';

export function getTransporter(): Transporter {
  const smtp = config.smtp();
  const key = JSON.stringify(smtp);
  if (!transporter || key !== transporterKey) {
    transporter?.close();
    transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      pool: true,
      maxConnections: 1,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 60_000,
    });
    transporterKey = key;
  }
  return transporter;
}

export interface OutgoingEmail {
  from: { name: string; address: string };
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  inReplyTo?: string;
  references?: string[];
  attachments?: { filename: string; path: string }[];
}

export async function sendEmail(mail: OutgoingEmail): Promise<{ messageId: string }> {
  const info = await getTransporter().sendMail({
    from: mail.from,
    replyTo: mail.replyTo || undefined,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    headers: mail.headers,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
    attachments: mail.attachments,
  });
  return { messageId: String(info.messageId ?? '') };
}

/** SMTP reply codes that mean the recipient address itself is bad. */
export function isPermanentRecipientFailure(err: unknown): boolean {
  const e = err as { responseCode?: number; code?: string; command?: string; response?: string };
  if (e?.code === 'EENVELOPE' && typeof e.responseCode === 'number' && e.responseCode >= 500) return true;
  if (typeof e?.responseCode === 'number' && [550, 551, 553].includes(e.responseCode) && /RCPT/i.test(e.command ?? '')) return true;
  return /user unknown|no such user|mailbox unavailable|does not exist|recipient address rejected/i.test(e?.response ?? '');
}
