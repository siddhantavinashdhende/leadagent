import { Nav } from '@/components/Nav';
import { requireAuth } from '@/lib/auth';
import { agentStatus } from '@/lib/agent-status';
import { logout } from '../login/actions';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireAuth();
  const status = agentStatus();
  return (
    <div className="min-h-dvh">
      <Nav agentState={status.state} agentLabel={status.label} logoutAction={logout} />
      <main className="lg:pl-60">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
