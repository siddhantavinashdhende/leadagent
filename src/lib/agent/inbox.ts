import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { config } from '../env';
import { logActivity } from '../repo/activity';
import { addSuppression, getLead, leadIdsForRecipient, stopSequence } from '../repo/leads';
import { getState, setState } from '../repo/settings';
import { errorMessage } from '../util';

// Watches the mailbox for replies, unsubscribe requests and bounces, and stops sequences accordingly.

const BOUNCE_FROM = /mailer-daemon|postmaster|mail delivery (subsystem|system)/i;
const BOUNCE_SUBJECT = /undeliver|delivery status notification|returned mail|failure notice|delivery has failed|could not be delivered|mail delivery failed/i;
const AUTO_REPLY_SUBJECT = /out of (the )?office|automatic reply|auto.?reply|autoreply|on leave|on vacation|away from (the )?office/i;
const UNSUBSCRIBE = /\b(unsubscribe|remove me|opt[ -]?out|stop (emailing|contacting|sending)|do not (email|contact)|don't (email|contact)|take me off)\b/i;

interface Cursor {
  uidValidity: string;
  uid: number;
}

export type InboxEvent = 'replied' | 'unsubscribed' | 'bounced' | 'ignored';

/** Classifies one incoming message and updates leads. Exported for tests. */
export function handleIncoming(input: {
  from: string;
  subject: string;
  text: string;
  autoSubmitted?: string | null;
}): { event: InboxEvent; emails: string[] } {
  const from = input.from.toLowerCase();
  const subject = input.subject;
  if (BOUNCE_FROM.test(from) || BOUNCE_SUBJECT.test(subject)) {
    const found = new Set<string>();
    const finalRecipient = /final-recipient:\s*rfc822;\s*<?([^\s>]+@[^\s>]+)>?/gi;
    for (const m of input.text.matchAll(finalRecipient)) found.add(m[1].toLowerCase());
    if (!found.size) {
      for (const m of input.text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}/gi)) found.add(m[0].toLowerCase());
    }
    const bounced: string[] = [];
    for (const email of found) {
      const leadIds = leadIdsForRecipient(email);
      if (!leadIds.length) continue;
      addSuppression(email, 'bounced');
      for (const id of leadIds) stopSequence(id, 'bounced');
      bounced.push(email);
    }
    return { event: bounced.length ? 'bounced' : 'ignored', emails: bounced };
  }

  const leadIds = leadIdsForRecipient(from);
  if (!leadIds.length) return { event: 'ignored', emails: [] };
  if (AUTO_REPLY_SUBJECT.test(subject) || (input.autoSubmitted && input.autoSubmitted !== 'no')) {
    return { event: 'ignored', emails: [] };
  }
  // Only look at the new part of the reply, not the quoted original (which contains our footer).
  const fresh = input.text.split(/\n(?:on .{5,120} wrote:|-----\s*original message|from:\s.*\n\s*sent:|>)/i)[0] ?? '';
  if (UNSUBSCRIBE.test(subject) || UNSUBSCRIBE.test(fresh.slice(0, 2000))) {
    addSuppression(from, 'unsubscribed');
    for (const id of leadIds) stopSequence(id, 'unsubscribed');
    return { event: 'unsubscribed', emails: [from] };
  }
  for (const id of leadIds) {
    const lead = getLead(id);
    if (lead && lead.status !== 'unsubscribed' && lead.status !== 'bounced') stopSequence(id, 'replied');
  }
  return { event: 'replied', emails: [from] };
}

export async function checkInbox(): Promise<void> {
  if (!config.imapConfigured()) return;
  const imap = config.imap();
  const client = new ImapFlow({
    host: imap.host,
    port: imap.port,
    secure: imap.secure,
    auth: { user: imap.user, pass: imap.pass },
    logger: false,
  });
  client.on('error', (err: Error) => logActivity('inbox', `IMAP connection error: ${err.message}`, { level: 'warn' }));
  try {
    await client.connect();
    const lock = await client.getMailboxLock(imap.mailbox);
    try {
      const mailbox = client.mailbox;
      if (!mailbox) return;
      const uidValidity = String(mailbox.uidValidity);
      const cursor = getState<Cursor | null>('imap_cursor', null);
      // First run (or mailbox reset): only look at the most recent messages.
      let start = cursor && cursor.uidValidity === uidValidity ? cursor.uid + 1 : Math.max(1, mailbox.uidNext - 200);
      if (start >= mailbox.uidNext) {
        setState('imap_cursor', { uidValidity, uid: mailbox.uidNext - 1 });
        return;
      }
      let maxUid = start - 1;
      let processed = 0;
      for await (const msg of client.fetch(`${start}:*`, { uid: true, source: { maxLength: 262_144 } }, { uid: true })) {
        maxUid = Math.max(maxUid, msg.uid);
        if (!msg.source) continue;
        try {
          const parsed = await simpleParser(msg.source);
          const from = parsed.from?.value?.[0]?.address ?? '';
          const autoSubmitted = parsed.headers.get('auto-submitted');
          const result = handleIncoming({
            from,
            subject: parsed.subject ?? '',
            text: `${parsed.text ?? ''}\n${msg.source.toString('utf8').slice(0, 50_000)}`,
            autoSubmitted: typeof autoSubmitted === 'string' ? autoSubmitted : null,
          });
          if (result.event !== 'ignored') {
            processed++;
            const label = { replied: 'replied', unsubscribed: 'asked to unsubscribe', bounced: 'bounced' }[result.event];
            logActivity('inbox', `${result.emails.join(', ')} ${label}; follow-ups stopped.`, {
              level: result.event === 'replied' ? 'success' : 'warn',
            });
          }
        } catch (err) {
          logActivity('inbox', `Could not parse message ${msg.uid}: ${errorMessage(err)}`, { level: 'warn' });
        }
      }
      setState('imap_cursor', { uidValidity, uid: maxUid });
      setState('imap_last_check', { at: new Date().toISOString(), processed });
    } finally {
      lock.release();
    }
  } catch (err) {
    logActivity('inbox', `Inbox check failed: ${errorMessage(err)}`, { level: 'warn' });
  } finally {
    await client.logout().catch(() => undefined);
  }
}
