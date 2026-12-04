import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isAuthenticated } from '@/lib/auth';
import { authConfigured } from '@/lib/session';
import { LoginForm } from './LoginForm';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await isAuthenticated()) redirect('/');
  const { next } = await searchParams;
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#256abf" />
            <circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" strokeWidth="2.4" />
            <circle cx="16" cy="16" r="3" fill="#fff" />
          </svg>
          <span className="text-lg font-semibold text-ink">Lead Agent</span>
        </div>
        <div className="rounded-xl border border-hairline bg-surface p-5 sm:p-6">
          <h1 className="mb-1 text-base font-semibold text-ink">Sign in</h1>
          <p className="mb-5 text-sm text-ink-2">Enter the admin password from your .env file.</p>
          <LoginForm next={next ?? '/'} configured={authConfigured()} />
        </div>
      </div>
    </main>
  );
}
