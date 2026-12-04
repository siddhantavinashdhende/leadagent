import { logActivity } from './repo/activity';
import { addSuppression, isSuppressed, leadIdsForRecipient, stopSequence } from './repo/leads';

/** Adds the address to the do-not-contact list and stops every sequence that targets it. */
export function unsubscribe(email: string): void {
  const already = isSuppressed(email);
  addSuppression(email, 'unsubscribed');
  for (const id of leadIdsForRecipient(email)) stopSequence(id, 'unsubscribed');
  if (!already) logActivity('inbox', `${email} unsubscribed using the link.`, { level: 'warn' });
}
