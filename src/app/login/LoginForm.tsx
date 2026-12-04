'use client';

import { useActionState } from 'react';
import { login, type LoginState } from './actions';
import { Field, Input, Notice } from '@/components/ui';
import { SubmitButton } from '@/components/SubmitButton';

export function LoginForm({ next, configured }: { next: string; configured: boolean }) {
  const [state, action] = useActionState<LoginState, FormData>(login, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      {!configured ? (
        <Notice tone="warning">
          No admin password is set. Add <code className="font-mono text-xs">ADMIN_PASSWORD</code> to your <code className="font-mono text-xs">.env</code> file (or run <code className="font-mono text-xs">npm run setup</code>) and restart.
        </Notice>
      ) : null}
      {state.error ? <Notice tone="critical">{state.error}</Notice> : null}
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
      </Field>
      <SubmitButton pendingText="Signing in…" className="w-full">
        Sign in
      </SubmitButton>
    </form>
  );
}
