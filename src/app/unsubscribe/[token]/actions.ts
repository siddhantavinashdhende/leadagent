'use server';

import { redirect } from 'next/navigation';
import { verifySignedValue } from '@/lib/secret';
import { unsubscribe } from '@/lib/unsubscribe';

export async function confirmUnsubscribe(formData: FormData): Promise<void> {
  const token = String(formData.get('token') ?? '');
  const email = verifySignedValue(token);
  if (!email) redirect(`/unsubscribe/${encodeURIComponent(token)}`);
  unsubscribe(email);
  redirect(`/unsubscribe/${encodeURIComponent(token)}?done=1`);
}
