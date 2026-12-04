import type { Metadata } from 'next';
import { getSettings } from '@/lib/repo/settings';
import { verifySignedValue } from '@/lib/secret';
import { confirmUnsubscribe } from './actions';

export const metadata: Metadata = { title: 'Unsubscribe', robots: { index: false } };

export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;
  const { done } = await searchParams;
  const email = verifySignedValue(decodeURIComponent(token));
  const sender = getSettings().sender_company || getSettings().sender_name || 'the sender';
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-xl border border-hairline bg-surface p-6 text-center">
        {!email ? (
          <>
            <h1 className="text-lg font-semibold text-ink">This link is not valid</h1>
            <p className="mt-2 text-sm text-ink-2">Reply to the email with the word “unsubscribe” and you will not be contacted again.</p>
          </>
        ) : done ? (
          <>
            <h1 className="text-lg font-semibold text-ink">You are unsubscribed</h1>
            <p className="mt-2 text-sm text-ink-2">
              {email} will not receive any more emails from {sender}.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-lg font-semibold text-ink">Unsubscribe</h1>
            <p className="mt-2 text-sm text-ink-2">
              Stop all emails from {sender} to <span className="font-medium text-ink">{email}</span>?
            </p>
            <form action={confirmUnsubscribe} className="mt-5">
              <input type="hidden" name="token" value={decodeURIComponent(token)} />
              <button type="submit" className="h-10 w-full rounded-lg bg-accent-strong px-4 text-sm font-medium text-white hover:brightness-110">
                Unsubscribe
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
