'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons';
import { cx } from './ui';

const ITEMS: { href: string; label: string; icon: IconName }[] = [
  { href: '/', label: 'Dashboard', icon: 'dashboard' },
  { href: '/profiles', label: 'Ideal clients', icon: 'target' },
  { href: '/leads', label: 'Leads', icon: 'users' },
  { href: '/campaigns', label: 'Outreach', icon: 'mail' },
  { href: '/activity', label: 'Activity', icon: 'activity' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
];

const STATE_DOT: Record<string, string> = {
  running: 'bg-good',
  paused: 'bg-warning',
  standby: 'bg-warning',
  offline: 'bg-critical',
};

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#256abf" />
        <circle cx="16" cy="16" r="8.5" fill="none" stroke="#fff" strokeWidth="2.4" />
        <circle cx="16" cy="16" r="3" fill="#fff" />
      </svg>
      <span className="text-[15px] font-semibold text-ink">Lead Agent</span>
    </Link>
  );
}

function Links({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-0.5">
      {ITEMS.map((item) => {
        const active = item.href === '/' ? pathname === '/' : pathname === item.href || pathname.startsWith(item.href + '/');
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? 'page' : undefined}
              className={cx(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition',
                active ? 'bg-accent-soft font-medium text-ink' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
              )}
            >
              <Icon name={item.icon} className="h-[18px] w-[18px]" />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AgentPill({ state, label }: { state: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-ink-2" title="Background agent status">
      <span className={cx('h-2 w-2 rounded-full', STATE_DOT[state] ?? 'bg-critical')} aria-hidden="true" />
      Agent: {label}
    </span>
  );
}

export function Nav({ agentState, agentLabel, logoutAction }: { agentState: string; agentLabel: string; logoutAction: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  const logout = (
    <form action={logoutAction}>
      <button type="submit" className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink">
        <Icon name="logout" className="h-[18px] w-[18px]" />
        Sign out
      </button>
    </form>
  );

  return (
    <>
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-hairline bg-page/95 px-4 backdrop-blur lg:hidden">
        <Brand />
        <div className="flex items-center gap-3">
          <AgentPill state={agentState} label={agentLabel} />
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="-mr-2 rounded-lg p-2 text-ink hover:bg-surface-2"
            aria-label="Open menu"
            aria-expanded={open}
          >
            <Icon name="menu" className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Mobile drawer */}
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close menu" onClick={() => setOpen(false)} />
          <nav className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-hairline bg-surface p-4">
            <div className="mb-6 flex items-center justify-between">
              <Brand />
              <button type="button" onClick={() => setOpen(false)} className="-mr-2 rounded-lg p-2 text-ink hover:bg-surface-2" aria-label="Close menu">
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>
            <Links onNavigate={() => setOpen(false)} />
            <div className="mt-auto border-t border-hairline pt-3">{logout}</div>
          </nav>
        </div>
      ) : null}

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col border-r border-hairline bg-surface px-3 py-5 lg:flex">
        <div className="mb-7 px-2">
          <Brand />
        </div>
        <nav aria-label="Main">
          <Links />
        </nav>
        <div className="mt-auto flex flex-col gap-3 border-t border-hairline px-1 pt-4">
          <div className="px-2">
            <AgentPill state={agentState} label={agentLabel} />
          </div>
          {logout}
        </div>
      </aside>
    </>
  );
}
