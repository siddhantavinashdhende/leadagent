'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { clearLoginFailures, endSession, loginBlocked, passwordMatches, recordLoginFailure, startSession } from '@/lib/auth';
import { authConfigured } from '@/lib/session';

export interface LoginState {
  error?: string;
}

function safeNext(value: FormDataEntryValue | null): string {
  const v = typeof value === 'string' ? value : '';
  return v.startsWith('/') && !v.startsWith('//') ? v : '/';
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (!authConfigured()) return { error: 'Set ADMIN_PASSWORD in your .env file, then restart the app.' };
  const h = await headers();
  const key = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'local';
  const wait = loginBlocked(key);
  if (wait) return { error: `Too many attempts. Try again in ${wait} seconds.` };
  const password = String(formData.get('password') ?? '');
  if (!passwordMatches(password)) {
    recordLoginFailure(key);
    return { error: 'That password is not correct.' };
  }
  clearLoginFailures(key);
  await startSession();
  redirect(safeNext(formData.get('next')));
}

export async function logout(): Promise<void> {
  await endSession();
  redirect('/login');
}
